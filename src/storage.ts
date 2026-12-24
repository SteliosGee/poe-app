import AsyncStorage from '@react-native-async-storage/async-storage';

const LAST_SEEN_KEY = 'poe_last_seen_guid';
const LAST_NOTIFIED_KEY = 'poe_last_notified_guid';
const NOTIFIED_GUIDS_KEY = 'poe_notified_guids';
const MAX_NOTIFIED_GUIDS = 50;

export async function getLastSeenGuid(): Promise<string> {
  try { return (await AsyncStorage.getItem(LAST_SEEN_KEY)) || ''; } catch { return ''; }
}

export async function setLastSeenGuid(guid: string): Promise<void> {
  try { await AsyncStorage.setItem(LAST_SEEN_KEY, guid); } catch (e) { console.error('Storage error:', e); }
}

export async function getLastNotifiedGuid(): Promise<string> {
  try { return (await AsyncStorage.getItem(LAST_NOTIFIED_KEY)) || ''; } catch { return ''; }
}

export async function setLastNotifiedGuid(guid: string): Promise<void> {
  try { await AsyncStorage.setItem(LAST_NOTIFIED_KEY, guid); } catch (e) { console.error('Storage error:', e); }
}

/**
 * Guids that have already been reported to the user by any notification path
 * (local check, foreground push, tap). Used to suppress duplicates between
 * the in-app checker and the GitHub Actions push pipeline.
 */
export async function getNotifiedGuids(): Promise<string[]> {
  try {
    const raw = await AsyncStorage.getItem(NOTIFIED_GUIDS_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((g): g is string => typeof g === 'string') : [];
  } catch {
    return [];
  }
}

export async function hasNotifiedGuid(guid: string): Promise<boolean> {
  return (await getNotifiedGuids()).includes(guid);
}

export async function addNotifiedGuids(guids: string[]): Promise<void> {
  if (guids.length === 0) return;
  try {
    const existing = await getNotifiedGuids();
    const merged = Array.from(new Set([...guids, ...existing])).slice(0, MAX_NOTIFIED_GUIDS);
    await AsyncStorage.setItem(NOTIFIED_GUIDS_KEY, JSON.stringify(merged));
  } catch (e) {
    console.error('Storage error:', e);
  }
}

const NOTIF_SETTINGS_PROMPT_KEY = 'poe_notif_settings_prompt_at';

/** Timestamp of the last "enable notifications in settings" prompt. */
export async function getNotifSettingsPromptAt(): Promise<number> {
  try {
    const raw = await AsyncStorage.getItem(NOTIF_SETTINGS_PROMPT_KEY);
    return raw ? Number(raw) || 0 : 0;
  } catch {
    return 0;
  }
}

export async function setNotifSettingsPromptAt(timestamp: number): Promise<void> {
  try {
    await AsyncStorage.setItem(NOTIF_SETTINGS_PROMPT_KEY, String(timestamp));
  } catch (e) {
    console.error('Storage error:', e);
  }
}
