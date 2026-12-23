const DISPATCH_URL =
  "https://api.github.com/repos/SteliosGee/poe-app/actions/workflows/news-notifications.yml/dispatches";

export default {
  async scheduled(controller, env, ctx) {
    if (!env.GITHUB_TOKEN) {
      console.error("poe-news-clock: GITHUB_TOKEN secret is missing");
      throw new Error("GITHUB_TOKEN secret is missing");
    }

    const response = await fetch(DISPATCH_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${env.GITHUB_TOKEN}`,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "poe-news-clock",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ ref: "master" }),
      signal: AbortSignal.timeout(15000),
    });

    if (response.status !== 204) {
      const body = await response.text().catch(() => "<unreadable body>");
      console.error(
        `poe-news-clock: GitHub workflow_dispatch failed with status ${response.status}: ${body}`,
      );
      throw new Error(`GitHub workflow_dispatch failed with status ${response.status}`);
    }

    console.log("poe-news-clock: workflow_dispatch succeeded (204)");
  },

  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === "GET" && url.pathname === "/") {
      return Response.json({ ok: true, service: "poe-news-clock" });
    }
    return new Response("Not Found", { status: 404 });
  },
};
