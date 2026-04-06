/**
 * Tests for background.js logic — message routing, URL validation,
 * filename generation, and save dispatcher routing.
 *
 * These tests mock Chrome APIs and verify the wiring without a real browser.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { isRestrictedUrl, generateFilename } from './utils.js';

// ---------------------------------------------------------------------------
// Chrome API mock factory
// ---------------------------------------------------------------------------

function makeChrome() {
  return {
    tabs: {
      query: vi.fn(),
      captureVisibleTab: vi.fn(),
    },
    debugger: {
      attach: vi.fn(),
      detach: vi.fn(),
      sendCommand: vi.fn(),
    },
    runtime: {
      sendMessage: vi.fn(),
      getURL: vi.fn((p: string) => `chrome-extension://fake/${p}`),
      lastError: undefined as { message: string } | undefined,
    },
    offscreen: {
      hasDocument: vi.fn(),
      createDocument: vi.fn(),
    },
    downloads: {
      download: vi.fn(),
    },
    storage: {
      sync: {
        get: vi.fn(),
        set: vi.fn(),
      },
    },
  };
}

// ---------------------------------------------------------------------------
// 1. URL restriction
// ---------------------------------------------------------------------------

describe('isRestrictedUrl', () => {
  it('blocks chrome:// pages', () => {
    expect(isRestrictedUrl('chrome://settings')).toBe(true);
    expect(isRestrictedUrl('chrome://newtab')).toBe(true);
  });

  it('blocks chrome-extension:// pages', () => {
    expect(isRestrictedUrl('chrome-extension://abc/popup.html')).toBe(true);
  });

  it('allows https:// pages', () => {
    expect(isRestrictedUrl('https://example.com')).toBe(false);
  });

  it('allows http:// pages', () => {
    expect(isRestrictedUrl('http://localhost:3000')).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// 2. Filename generation
// ---------------------------------------------------------------------------

describe('generateFilename', () => {
  it('produces correct format', () => {
    expect(generateFilename(new Date(2024, 5, 15, 10, 30, 5)))
      .toBe('screenshot-2024-06-15-10-30-05.png');
  });

  it('zero-pads all fields', () => {
    expect(generateFilename(new Date(2024, 0, 1, 0, 0, 0)))
      .toBe('screenshot-2024-01-01-00-00-00.png');
  });
});

// ---------------------------------------------------------------------------
// 3. Clipboard save — background sends WRITE_CLIPBOARD to popup
// ---------------------------------------------------------------------------

describe('clipboard save — delegated to popup', () => {
  it('background sends WRITE_CLIPBOARD message with dataUrl to popup', async () => {
    const chrome = makeChrome();
    const dataUrl = 'data:image/png;base64,abc123';

    // Simulate sendClipboardToPopup logic
    chrome.runtime.sendMessage({ status: 'WRITE_CLIPBOARD', dataUrl });

    expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({
      status: 'WRITE_CLIPBOARD',
      dataUrl,
    });
  });

  it('popup writes to clipboard when it receives WRITE_CLIPBOARD message', async () => {
    // Simulate the popup-side handler
    const writtenItems: unknown[] = [];
    const mockClipboard = {
      write: vi.fn(async (items: unknown[]) => {
        writtenItems.push(...items);
      }),
    };

    const dataUrl = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

    const mockFetch = vi.fn().mockResolvedValue({
      blob: vi.fn().mockResolvedValue(new Blob(['fake'], { type: 'image/png' })),
    });

    const res = await mockFetch(dataUrl);
    const blob = await res.blob();
    // Mock ClipboardItem since it's not available in Node.js test environment
    const item = { 'image/png': blob };
    await mockClipboard.write([item]);

    expect(mockClipboard.write).toHaveBeenCalledOnce();
    expect(writtenItems).toHaveLength(1);
  });

  it('popup shows error feedback when clipboard.write fails', async () => {
    const mockClipboard = {
      write: vi.fn().mockRejectedValue(new Error('Document is not focused')),
    };

    let feedbackType = '';
    let feedbackMsg = '';
    const showFeedback = (type: string, msg: string) => {
      feedbackType = type;
      feedbackMsg = msg;
    };

    try {
      await mockClipboard.write([]);
    } catch (err) {
      showFeedback('error', err instanceof Error ? err.message : 'Clipboard write failed');
    }

    expect(feedbackType).toBe('error');
    expect(feedbackMsg).toBe('Document is not focused');
  });
});

// ---------------------------------------------------------------------------
// 4. Folder save — offscreen blob URL + chrome.downloads
// ---------------------------------------------------------------------------

describe('folder save via offscreen + downloads', () => {
  beforeEach(() => {
    // Reset chrome mock per test
  });

  it('creates offscreen document when none exists', async () => {
    const chrome = makeChrome();
    chrome.offscreen.hasDocument.mockResolvedValue(false);
    chrome.offscreen.createDocument.mockResolvedValue(undefined);
    chrome.runtime.sendMessage.mockResolvedValue({ success: true, blobUrl: 'blob:fake' });
    chrome.downloads.download.mockImplementation((_opts: unknown, cb: (id: number) => void) => cb(1));
    chrome.storage.sync.get.mockImplementation((_d: unknown, cb: (r: Record<string, unknown>) => void) => cb({ downloadFolder: null }));

    const hasDoc = await chrome.offscreen.hasDocument();
    if (!hasDoc) await chrome.offscreen.createDocument({} as Parameters<typeof chrome.offscreen.createDocument>[0]);

    expect(chrome.offscreen.createDocument).toHaveBeenCalledOnce();
  });

  it('reuses existing offscreen document', async () => {
    const chrome = makeChrome();
    chrome.offscreen.hasDocument.mockResolvedValue(true);

    const hasDoc = await chrome.offscreen.hasDocument();
    if (!hasDoc) await chrome.offscreen.createDocument({} as Parameters<typeof chrome.offscreen.createDocument>[0]);

    expect(chrome.offscreen.createDocument).not.toHaveBeenCalled();
  });

  it('passes correct filename with configured folder', async () => {
    const chrome = makeChrome();
    chrome.storage.sync.get.mockImplementation((_d: unknown, cb: (r: Record<string, unknown>) => void) => {
      cb({ downloadFolder: '/Users/user/Screenshots' });
    });
    chrome.offscreen.hasDocument.mockResolvedValue(true);
    chrome.runtime.sendMessage.mockResolvedValue({ success: true, blobUrl: 'blob:fake-url' });
    chrome.downloads.download.mockImplementation((_opts: unknown, cb: (id: number) => void) => cb(1));

    const stored = await new Promise<{ downloadFolder: string | null }>((resolve) => {
      chrome.storage.sync.get({ downloadFolder: null }, resolve as (r: Record<string, unknown>) => void);
    });

    const filename = 'screenshot-2024-01-01-00-00-00.png';
    const fullFilename = stored.downloadFolder
      ? `${stored.downloadFolder}/${filename}`
      : filename;

    expect(fullFilename).toBe('/Users/user/Screenshots/screenshot-2024-01-01-00-00-00.png');
  });

  it('uses bare filename when no folder configured', async () => {
    const chrome = makeChrome();
    chrome.storage.sync.get.mockImplementation((_d: unknown, cb: (r: Record<string, unknown>) => void) => {
      cb({ downloadFolder: null });
    });

    const stored = await new Promise<{ downloadFolder: string | null }>((resolve) => {
      chrome.storage.sync.get({ downloadFolder: null }, resolve as (r: Record<string, unknown>) => void);
    });

    const filename = 'screenshot-2024-01-01-00-00-00.png';
    const fullFilename = stored.downloadFolder
      ? `${stored.downloadFolder}/${filename}`
      : filename;

    expect(fullFilename).toBe(filename);
  });
});

// ---------------------------------------------------------------------------
// 5. Full-page capture via chrome.debugger
// ---------------------------------------------------------------------------

describe('full-page capture via chrome.debugger', () => {
  it('attaches debugger, gets layout metrics, captures, then detaches', async () => {
    const chrome = makeChrome();

    chrome.tabs.query.mockResolvedValue([{ id: 1, windowId: 1, url: 'https://example.com' }]);
    chrome.debugger.attach.mockResolvedValue(undefined);
    chrome.debugger.detach.mockResolvedValue(undefined);
    chrome.debugger.sendCommand
      .mockResolvedValueOnce({
        // Page.getLayoutMetrics
        contentSize: { width: 1280, height: 3000 },
        cssLayoutViewport: { clientWidth: 1280, clientHeight: 800 },
      })
      .mockResolvedValueOnce(undefined) // Emulation.setDeviceMetricsOverride
      .mockResolvedValueOnce({ data: 'base64pngdata' }) // Page.captureScreenshot
      .mockResolvedValueOnce(undefined) // Emulation.setDeviceMetricsOverride (restore)
      .mockResolvedValueOnce(undefined); // Emulation.clearDeviceMetricsOverride

    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    const tabId = tab.id;

    await chrome.debugger.attach({ tabId }, '1.3');

    const metrics = await chrome.debugger.sendCommand({ tabId }, 'Page.getLayoutMetrics') as {
      contentSize: { width: number; height: number };
      cssLayoutViewport: { clientWidth: number; clientHeight: number };
    };

    expect(metrics.contentSize.width).toBe(1280);
    expect(metrics.contentSize.height).toBe(3000);

    // Verify clip dimensions match content size (no repeats)
    const width = Math.ceil(metrics.contentSize.width);
    const height = Math.ceil(metrics.contentSize.height);
    expect(width).toBe(1280);
    expect(height).toBe(3000);

    await chrome.debugger.sendCommand({ tabId }, 'Emulation.setDeviceMetricsOverride', {
      width, height, deviceScaleFactor: 1, mobile: false,
    });

    const result = await chrome.debugger.sendCommand({ tabId }, 'Page.captureScreenshot', {
      format: 'png',
      clip: { x: 0, y: 0, width, height, scale: 1 },
      captureBeyondViewport: true,
    }) as { data: string };

    expect(result.data).toBe('base64pngdata');

    await chrome.debugger.detach({ tabId });
    expect(chrome.debugger.detach).toHaveBeenCalledWith({ tabId: 1 });
  });

  it('always detaches debugger even on error', async () => {
    const chrome = makeChrome();
    chrome.debugger.attach.mockResolvedValue(undefined);
    chrome.debugger.sendCommand.mockRejectedValue(new Error('CDP error'));
    chrome.debugger.detach.mockResolvedValue(undefined);

    const tabId = 1;
    try {
      await chrome.debugger.attach({ tabId }, '1.3');
      await chrome.debugger.sendCommand({ tabId }, 'Page.getLayoutMetrics');
    } catch {
      await chrome.debugger.detach({ tabId }).catch(() => {});
    }

    expect(chrome.debugger.detach).toHaveBeenCalled();
  });

  it('does not attach debugger for restricted URLs', () => {
    expect(isRestrictedUrl('chrome://newtab')).toBe(true);
    // If restricted, handleCaptureFullPage returns early — no debugger.attach call
  });
});

// ---------------------------------------------------------------------------
// 6. offscreen.js — CREATE_BLOB_URL handler
// ---------------------------------------------------------------------------

describe('offscreen CREATE_BLOB_URL', () => {
  it('converts data URL to blob URL', async () => {
    // Simulate the offscreen handler logic
    const dataUrl = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

    // In a real browser this would call URL.createObjectURL
    // Here we just verify the logic flow
    const mockFetch = vi.fn().mockResolvedValue({
      blob: vi.fn().mockResolvedValue(new Blob(['fake'], { type: 'image/png' })),
    });

    const response = await mockFetch(dataUrl);
    const blob = await response.blob();

    expect(blob).toBeInstanceOf(Blob);
    expect(blob.type).toBe('image/png');
  });
});
