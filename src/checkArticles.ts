import { fetchRSSFeed, getNewItems } from './rss';
import { sendNotification } from './notify';
import { getNewsStateUrl } from './config';
import { getStoredPushToken } from './push';
import {
  getLastSeenGuid,
  setLastSeenGuid,
  setLastNotifiedGuid,
  getNotifiedGuids,
  addNotifiedGuids,
} from './storage';
import type { RSSItem } from './rss';

export type CheckOutcome = 'initialized' | 'notified' | 'no-new-articles' | 'failed';

/**
 * 'launch' runs after a cold start, when articles may have arrived while the
 * app was closed; 'check' runs while the app is in the foreground.
 */
export type CheckMode = 'launch' | 'check';

/** Mirrors MAX_NEW_ARTICLES - how far back the push reconciliation looks. */
const RECONCILE_LIMIT = 50;

let inFlight: Promise<CheckOutcome> | null = null;

/**
 * Fetches the feed, notifies about articles published since the last check and
 * updates the stored markers. Safe to call from the app launch, from the
 * foreground interval and from the background task at the same time - overlapping
 * calls share a single run.
 */
export function checkAndNotify(mode: CheckMode = 'check'): Promise<CheckOutcome> {
  if (!inFlight) {
    inFlight = runCheck(mode)
      .catch((error): CheckOutcome => {
        console.error('Article check failed:', error);
        return 'failed';
      })
      .finally(() => {
        inFlight = null;
      });
  }
  return inFlight;
}

/**
 * Best-effort: reads the state file committed by the GitHub Actions cron and
 * marks everything from its push frontier onwards as already notified, so
 * articles delivered as remote pushes while the app was closed are not
 * repeated locally. Never throws and never fails the check.
 */
async function reconcilePushedGuids(items: RSSItem[]): Promise<void> {
  const url = getNewsStateUrl();
  if (!url) return;
  try {
    const response = await fetch(url);
    if (!response.ok) {
      console.warn(`Push state fetch failed: HTTP ${response.status}`);
      return;
    }
    const state = (await response.json()) as { lastPushedGuid?: unknown };
    const pushedGuid = typeof state.lastPushedGuid === 'string' ? state.lastPushedGuid : '';
    if (!pushedGuid) return;

    // The cron pushes articles contiguously, so the pushed article and every
    // older item in the feed have already been delivered remotely.
    const index = items.findIndex(item => item.guid === pushedGuid);
    if (index === -1) return;
    await addNotifiedGuids(
      items.slice(index, index + RECONCILE_LIMIT).map(item => item.guid)
    );
  } catch (error) {
    console.warn('Push state reconciliation failed:', error);
  }
}

async function runCheck(mode: CheckMode): Promise<CheckOutcome> {
  try {
    const items = await fetchRSSFeed();
    if (items.length === 0) return 'failed';

    if (mode === 'launch' && !getNewsStateUrl() && (await getStoredPushToken())) {
      // Push pipeline (GitHub Actions cron) owns notifications for the period
      // while the app was closed. Without a readable state file the safest
      // launch behaviour is to mark everything currently in the feed as
      // handled: the cron either already delivered these articles or will
      // deliver them shortly, so re-notifying here would create duplicates.
      await setLastSeenGuid(items[0].guid);
      await setLastNotifiedGuid(items[0].guid);
      await addNotifiedGuids(items.map(item => item.guid));
      return 'initialized';
    }

    await reconcilePushedGuids(items);

    const lastSeen = await getLastSeenGuid();
    if (!lastSeen) {
      // First run: remember the current newest article without notifying about it.
      await setLastSeenGuid(items[0].guid);
      await setLastNotifiedGuid(items[0].guid);
      await addNotifiedGuids([items[0].guid]);
      return 'initialized';
    }

    const newItems = getNewItems(items, lastSeen);
    if (newItems.length === 0) return 'no-new-articles';

    const notified = new Set(await getNotifiedGuids());
    const toNotify = newItems.filter(item => !notified.has(item.guid));
    const newestGuid = newItems[0].guid;

    if (toNotify.length === 0) {
      // Everything new was already reported (push pipeline or an earlier run).
      await setLastSeenGuid(newestGuid);
      return 'no-new-articles';
    }

    let anyFailed = false;
    for (const item of toNotify) {
      const sent = await sendNotification(
        'Νέο Άρθρο - Π.Ο.Ε.',
        item.title,
        item.link,
        item.guid
      );
      if (sent) {
        // Record each delivered guid immediately so a retry after a partial
        // failure never notifies about the same article twice.
        await addNotifiedGuids([item.guid]);
      } else {
        anyFailed = true;
      }
    }
    if (anyFailed) {
      // Keep the markers untouched; the next check recomputes newItems and the
      // notified-guid filter skips the articles already delivered above.
      return 'failed';
    }

    await setLastNotifiedGuid(newestGuid);
    await setLastSeenGuid(newestGuid);
    return 'notified';
  } catch (error) {
    console.error('Article check failed:', error);
    return 'failed';
  }
}
