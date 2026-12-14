import Constants from 'expo-constants';

/**
 * URL of the JSON state file that the GitHub Actions cron commits after it
 * sends a push (`.news-state.json` in the repository). When configured, every
 * article check reconciles against it so articles already delivered as remote
 * pushes are not notified a second time locally.
 *
 * Empty string disables the reconciliation (legacy local-only behaviour).
 */
export function getNewsStateUrl(): string {
  const extra = Constants.expoConfig?.extra as { newsStateUrl?: unknown } | undefined;
  return typeof extra?.newsStateUrl === 'string' ? extra.newsStateUrl : '';
}
