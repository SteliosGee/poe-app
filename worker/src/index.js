const OWNER = "SteliosGee";
const REPO = "poe-app";
const WORKFLOW = "news-notifications.yml";
const ALERT_WORKFLOW = "pipeline-alert.yml";
const DISPATCH_URL = `https://api.github.com/repos/${OWNER}/${REPO}/actions/workflows/${WORKFLOW}/dispatches`;
const ALERT_DISPATCH_URL = `https://api.github.com/repos/${OWNER}/${REPO}/actions/workflows/${ALERT_WORKFLOW}/dispatches`;
const RUNS_URL = `https://api.github.com/repos/${OWNER}/${REPO}/actions/workflows/${WORKFLOW}/runs?per_page=20`;

const STATE_KEY = "monitor_state";
// If no successful run finished within this window, treat the pipeline as stalled.
const STALL_MS = 20 * 60 * 1000;
// Minimum gap between repeated alerts for the same continuous problem.
const ALERT_COOLDOWN_MS = 3 * 60 * 60 * 1000;
// Only the newest N failed runs are remembered so old runs never re-alert.
const MAX_ALERTED_RUN_IDS = 40;
const FAILED_CONCLUSIONS = ["failure", "timed_out", "startup_failure", "action_required"];

function ghHeaders(token) {
  return {
    Authorization: `Bearer ${token}`,
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "poe-news-clock",
  };
}

async function loadState(env) {
  try {
    const state = await env.POE_MONITOR.get(STATE_KEY, "json");
    return state || { alertedRunIds: [], unhealthy: null, lastAlertAt: 0 };
  } catch (error) {
    console.error("poe-monitor: could not read KV state", error);
    return { alertedRunIds: [], unhealthy: null, lastAlertAt: 0 };
  }
}

async function saveState(env, state) {
  try {
    await env.POE_MONITOR.put(STATE_KEY, JSON.stringify(state));
  } catch (error) {
    console.error("poe-monitor: could not save KV state", error);
  }
}

/**
 * Delivers a monitor alert through GitHub Issues: dispatches pipeline-alert.yml,
 * which runs as github-actions[bot] and creates/comments/closes an issue
 * assigned to the repo owner (GitHub emails the owner on assignment and on
 * comments to issues they are involved in).
 */
async function sendAlert(env, { action, key, title, body }) {
  if (!env.GITHUB_TOKEN) {
    console.error(`poe-monitor: cannot dispatch alert (${key}): GITHUB_TOKEN missing`);
    return false;
  }
  try {
    const res = await fetch(ALERT_DISPATCH_URL, {
      method: "POST",
      headers: { ...ghHeaders(env.GITHUB_TOKEN), "Content-Type": "application/json" },
      body: JSON.stringify({
        ref: "master",
        inputs: {
          action,
          key: String(key),
          title: title || "",
          body: body || "",
        },
      }),
      signal: AbortSignal.timeout(15000),
    });
    if (res.status !== 204) {
      const text = await res.text().catch(() => "");
      console.error(`poe-monitor: alert workflow dispatch failed (${res.status}) for ${key}: ${text}`);
      return false;
    }
    console.log(`poe-monitor: alert dispatched (${action} ${key}): ${title || ""}`);
    return true;
  } catch (error) {
    console.error(`poe-monitor: alert dispatch error for ${key}`, error);
    return false;
  }
}

/**
 * Sends an alert for a continuous problem (dispatch failure, GitHub auth
 * error, stalled pipeline), rate-limited while the same kind of problem
 * persists.
 */
async function alertPersistent(env, state, kind, title, body) {
  const now = Date.now();
  if (state.unhealthy && state.unhealthy.kind === kind) {
    if (now - state.lastAlertAt < ALERT_COOLDOWN_MS) return false;
  }
  state.lastAlertAt = now;
  state.unhealthy = { kind, detail: body };
  await sendAlert(env, {
    action: "open",
    key: `kind:${kind}`,
    title,
    body: `${body}\n\nTime: ${new Date(now).toISOString()}`,
  });
  return true;
}

async function checkPipeline(env, dispatchOk, dispatchError) {
  const now = Date.now();
  const state = await loadState(env);

  // 1) Dispatch itself failing (bad/expired PAT, GitHub API outage, network).
  if (!dispatchOk) {
    await alertPersistent(
      env,
      state,
      "dispatch",
      "Workflow dispatch FAILED",
      `The Cloudflare Worker could not trigger the GitHub workflow.\nError: ${dispatchError}\n\nPush notifications will stop until this is fixed. Check the GITHUB_TOKEN secret (fine-grained PAT with Actions read/write) and the GitHub status page.`
    );
  }

  // 2) Inspect recent workflow runs.
  let latestSuccessAt = state.latestSuccessAt || 0;
  let githubOk = true;
  try {
    const res = await fetch(RUNS_URL, {
      headers: ghHeaders(env.GITHUB_TOKEN),
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) {
      githubOk = false;
      const body = await res.text().catch(() => "");
      console.error(`poe-monitor: GitHub runs API ${res.status}: ${body}`);
      await alertPersistent(
        env,
        state,
        "github-api",
        `GitHub API error (${res.status})`,
        `The monitor could not read workflow runs from GitHub (HTTP ${res.status}).\n${body}\n\nThis usually means the fine-grained PAT expired or lost its Actions/Workflows permission, or GitHub is having an outage.`
      );
    } else {
      const data = await res.json();
      const runs = Array.isArray(data.workflow_runs) ? data.workflow_runs : [];
      const alerted = new Set(state.alertedRunIds || []);

      // Alert once per failed run (newest failures first).
      const failed = runs
        .filter(r => FAILED_CONCLUSIONS.includes(r.conclusion) && !alerted.has(r.id))
        .slice(0, 3);
      for (const run of failed) {
        const ok = await sendAlert(env, {
          action: "open",
          key: `run:${run.id}`,
          title: `Workflow run #${run.run_number} ${run.conclusion}`,
          body: `A run of ${WORKFLOW} finished with conclusion "${run.conclusion}".\n\nRun: ${run.html_url}\nEvent: ${run.event}\nStarted: ${run.run_started_at || run.created_at}\nFinished: ${run.updated_at}\n\nWhat to do: open the run log above. The usual suspects are the "Check feed and send push notifications" step (RSS feed down/changed, Expo push error, missing secret) and the "Commit updated push state" step.`,
        });
        if (ok) {
          alerted.add(run.id);
          state.lastAlertAt = Date.now();
        }
      }
      state.alertedRunIds = Array.from(alerted).slice(-MAX_ALERTED_RUN_IDS);

      // Track the most recent success timestamp from the run list.
      for (const run of runs) {
        if (run.conclusion === "success") {
          const t = Date.parse(run.updated_at || "");
          if (!Number.isNaN(t) && t > latestSuccessAt) latestSuccessAt = t;
        }
      }

      // 3) Stalled pipeline: no successful run finished in STALL_MS.
      if (latestSuccessAt > 0 && now - latestSuccessAt > STALL_MS) {
        const mins = Math.round((now - latestSuccessAt) / 60000);
        await alertPersistent(
          env,
          state,
          "stall",
          `No successful run for ${mins} minutes`,
          `The last successful run of ${WORKFLOW} finished ${mins} minutes ago (limit ${Math.round(STALL_MS / 60000)} min).\n\nEither the Worker cron is not firing, the workflow is queued/failing silently, or GitHub delays runs.\nLatest runs: ${runs
            .slice(0, 5)
            .map(r => `#${r.run_number}=${r.conclusion || r.status}`)
            .join(", ")}`
        );
      } else if (dispatchOk && githubOk && state.unhealthy) {
        // Pipeline recovered: resolve the open alert issue.
        await sendAlert(env, {
          action: "resolve",
          key: `kind:${state.unhealthy.kind}`,
          title: "Pipeline recovered",
          body: `The pipeline is healthy again. Latest runs: ${runs
            .slice(0, 5)
            .map(r => `#${r.run_number}=${r.conclusion || r.status}`)
            .join(", ")}`,
        });
        state.unhealthy = null;
      }
    }
  } catch (error) {
    console.error("poe-monitor: check failed", error);
  }

  state.latestSuccessAt = latestSuccessAt;
  state.lastCheckedAt = now;
  state.lastDispatchOk = dispatchOk;
  await saveState(env, state);
}

export default {
  async scheduled(controller, env, ctx) {
    let dispatchOk = true;
    let dispatchError = "";

    if (!env.GITHUB_TOKEN) {
      dispatchOk = false;
      dispatchError = "GITHUB_TOKEN secret is missing";
      console.error("poe-news-clock: " + dispatchError);
    } else {
      try {
        const response = await fetch(DISPATCH_URL, {
          method: "POST",
          headers: { ...ghHeaders(env.GITHUB_TOKEN), "Content-Type": "application/json" },
          body: JSON.stringify({ ref: "master" }),
          signal: AbortSignal.timeout(15000),
        });
        if (response.status !== 204) {
          const body = await response.text().catch(() => "<unreadable body>");
          dispatchOk = false;
          dispatchError = `status ${response.status}: ${body}`;
          console.error(`poe-news-clock: GitHub workflow_dispatch failed with ${dispatchError}`);
        } else {
          console.log("poe-news-clock: workflow_dispatch succeeded (204)");
        }
      } catch (error) {
        dispatchOk = false;
        dispatchError = String(error && error.message ? error.message : error);
        console.error("poe-news-clock: dispatch request error", error);
      }
    }

    // Monitor runs after the dispatch attempt regardless of its outcome.
    await checkPipeline(env, dispatchOk, dispatchError);
  },

  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === "GET" && url.pathname === "/") {
      const state = await loadState(env);
      return Response.json({
        ok: true,
        service: "poe-news-clock",
        alertChannel: "github-issues",
        lastCheckedAt: state.lastCheckedAt ? new Date(state.lastCheckedAt).toISOString() : null,
        lastDispatchOk: state.lastDispatchOk ?? null,
        unhealthy: state.unhealthy || null,
        latestSuccessAt: state.latestSuccessAt
          ? new Date(state.latestSuccessAt).toISOString()
          : null,
      });
    }
    return new Response("Not Found", { status: 404 });
  },
};
