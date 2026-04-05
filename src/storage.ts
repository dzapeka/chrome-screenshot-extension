export type CaptureMode = 'viewport' | 'fullpage';
export type SaveMode = 'clipboard' | 'folder';

export interface SyncStorage {
  captureMode: CaptureMode;
  saveMode: SaveMode;
  downloadFolder: string | null;
}

const DEFAULTS: SyncStorage = {
  captureMode: 'viewport',
  saveMode: 'clipboard',
  downloadFolder: null,
};

/**
 * Reads user preferences from chrome.storage.sync, filling in defaults for any missing keys.
 */
export function readPreferences(): Promise<SyncStorage> {
  return new Promise((resolve) => {
    chrome.storage.sync.get(DEFAULTS as unknown as Record<string, unknown>, (result) => {
      resolve(result as unknown as SyncStorage);
    });
  });
}

/**
 * Writes a partial set of preferences to chrome.storage.sync.
 */
export function writePreferences(prefs: Partial<SyncStorage>): Promise<void> {
  return new Promise((resolve) => {
    chrome.storage.sync.set(prefs as Record<string, unknown>, () => {
      resolve();
    });
  });
}
