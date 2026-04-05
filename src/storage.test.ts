import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as fc from 'fast-check';
import { readPreferences, writePreferences, type CaptureMode, type SaveMode } from './storage.js';

type StoreMock = Record<string, unknown>;

function makeStorageMock(initial: StoreMock = {}) {
  const store: StoreMock = { ...initial };
  return {
    get: vi.fn((defaults: StoreMock, cb: (result: StoreMock) => void) => {
      cb({ ...defaults, ...store });
    }),
    set: vi.fn((values: StoreMock, cb: () => void) => {
      Object.assign(store, values);
      cb();
    }),
  };
}

declare global {
  // eslint-disable-next-line no-var
  var chrome: { storage: { sync: ReturnType<typeof makeStorageMock> } };
}

beforeEach(() => {
  globalThis.chrome = { storage: { sync: makeStorageMock() } };
});

describe('readPreferences', () => {
  it('returns defaults when storage is empty', async () => {
    const prefs = await readPreferences();
    expect(prefs).toEqual({ captureMode: 'viewport', saveMode: 'clipboard', downloadFolder: null });
  });

  it('returns stored values when present', async () => {
    globalThis.chrome.storage.sync = makeStorageMock({
      captureMode: 'fullpage',
      saveMode: 'folder',
      downloadFolder: '/home/user/screenshots',
    });
    const prefs = await readPreferences();
    expect(prefs.captureMode).toBe('fullpage');
    expect(prefs.saveMode).toBe('folder');
    expect(prefs.downloadFolder).toBe('/home/user/screenshots');
  });
});

describe('writePreferences', () => {
  it('persists values that are then readable', async () => {
    await writePreferences({ captureMode: 'fullpage', saveMode: 'folder' });
    const prefs = await readPreferences();
    expect(prefs.captureMode).toBe('fullpage');
    expect(prefs.saveMode).toBe('folder');
    expect(prefs.downloadFolder).toBeNull();
  });

  it('resolves without error', async () => {
    await expect(writePreferences({ captureMode: 'viewport' })).resolves.toBeUndefined();
  });
});

// Validates: Requirements 5.6
// Tag: Feature: chrome-screenshot-extension, Property 1: preferences storage round-trip
describe('Property 1: preferences storage round-trip', () => {
  const captureModeArb = fc.constantFrom<CaptureMode>('viewport', 'fullpage');
  const saveModeArb = fc.constantFrom<SaveMode>('clipboard', 'folder');

  it('write then read returns the exact same captureMode and saveMode', async () => {
    await fc.assert(
      fc.asyncProperty(captureModeArb, saveModeArb, async (captureMode, saveMode) => {
        globalThis.chrome = { storage: { sync: makeStorageMock() } };
        await writePreferences({ captureMode, saveMode });
        const prefs = await readPreferences();
        expect(prefs.captureMode).toBe(captureMode);
        expect(prefs.saveMode).toBe(saveMode);
      }),
      { numRuns: 100 },
    );
  });

  it('simulates popup open/close cycles: restored values match last written values', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.record({ captureMode: captureModeArb, saveMode: saveModeArb }), {
          minLength: 1,
          maxLength: 10,
        }),
        async (writes) => {
          globalThis.chrome = { storage: { sync: makeStorageMock() } };
          for (const prefs of writes) {
            await readPreferences();
            await writePreferences(prefs);
          }
          const last = writes[writes.length - 1]!;
          const restored = await readPreferences();
          expect(restored.captureMode).toBe(last.captureMode);
          expect(restored.saveMode).toBe(last.saveMode);
        },
      ),
      { numRuns: 100 },
    );
  });
});
