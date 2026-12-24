const { withAndroidManifest } = require('expo/config-plugins');

/**
 * Permissions we never want in the release manifest: the app only needs
 * network access plus push/notification plumbing (INTERNET, ACCESS_NETWORK_STATE,
 * POST_NOTIFICATIONS, RECEIVE_BOOT_COMPLETED, VIBRATE). The rest are either
 * pulled in by Expo/library defaults or left over from earlier prebuilds:
 *   - FOREGROUND_SERVICE / WAKE_LOCK — no foreground service is used
 *   - SCHEDULE_EXACT_ALARM — jobs are inexact (WorkManager / cron pushes)
 *   - READ/WRITE_EXTERNAL_STORAGE — WebView uses SAF for file inputs
 *   - SYSTEM_ALERT_WINDOW — debug-only overlay permission, not needed in release
 * Removed entries are also marked tools:node="remove" so library manifests
 * cannot reintroduce them during merging.
 */
const REMOVE_PERMISSIONS = [
  'FOREGROUND_SERVICE',
  'WAKE_LOCK',
  'SCHEDULE_EXACT_ALARM',
  'READ_EXTERNAL_STORAGE',
  'WRITE_EXTERNAL_STORAGE',
  'SYSTEM_ALERT_WINDOW',
];

function withTrimPermissions(config) {
  return withAndroidManifest(config, cfg => {
    const manifest = cfg.modResults.manifest;
    if (!manifest.$['xmlns:tools']) {
      manifest.$['xmlns:tools'] = 'http://schemas.android.com/tools';
    }
    const removedNames = REMOVE_PERMISSIONS.map(p => `android.permission.${p}`);
    const keep = (manifest['uses-permission'] || []).filter(
      perm => !removedNames.includes(perm.$?.['android:name'])
    );
    const present = new Set(keep.map(perm => perm.$?.['android:name']));
    for (const name of removedNames) {
      if (!present.has(name)) {
        keep.push({ $: { 'android:name': name, 'tools:node': 'remove' } });
      }
    }
    manifest['uses-permission'] = keep;
    return cfg;
  });
}

module.exports = withTrimPermissions;
