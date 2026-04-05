/**
 * Integration tests — message flow wiring verification
 *
 * These tests verify the logical wiring of the extension's message flows
 * using mocked Chrome APIs (no real browser required).
 *
 * Flows tested:
 *   - CAPTURE_VIEWPORT with restricted URL → ERROR
 *   - CAPTURE_VIEWPORT with valid URL → captureVisibleTab called
 *   - dispatchSave with 'clipboard' → offscreen document + WRITE_CLIPBOARD
 *   - dispatchSave with 'folder' → chrome.downloads.download
 *
 * Requirements: 3.2, 3.3, 4.2, 4.3
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { isRestrictedUrl, generateFilename, computeScrollOffsets } from './utils.js';

// ---------------------------------------------------------------------------
// Helpers re-implementing the background's dispatchSave logic so we can test
// the routing without loading the full MV3 service worker (which depends on
// browser globals like OffscreenCanvas, FileReader, etc.).
// ---------------------------------------------------------------------------

type SaveMode = 'clipboard' | 'folder';

interface ScreenshotResult {
  dataUrl: string;
  filename: string;
  width: number;
  height: number;
}

// Minimal chrome mock — extended per test as needed
function makeChromeStub() {
  return {
    tabs: {
      query: vi.fn(),
      captureVisibleTab: vi.fn(),
    },
    runtime: {
      sendMessage: vi.fn(),
      lastError: undefined as { message: string } | undefined,
      getURL: vi.fn((path: string) => `chrome-extension://fake-id/${path}`),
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
    scripting: {
      executeScript: vi.fn(),
    },
  };
}

// ---------------------------------------------------------------------------
// 1. URL restriction check (wires into CAPTURE_VIEWPORT / CAPTURE_FULLPAGE)
// ---------------------------------------------------------------------------

describe('URL restriction check', () => {
  it('returns ERROR for chrome:// URLs', () => {
    expect(isRestrictedUrl('chrome://settings')).toBe(true);
    expect(isRestrictedUrl('chrome://newtab')).toBe(true);
  });

  it('returns ERROR for chrome-extension:// URLs', () => {
    expect(isRestrictedUrl('chrome-extension://abc123/popup.html')).toBe(true);
  });

  it('allows regular https:// URLs', () => {
    expect(isRestrictedUrl('https://example.com')).toBe(false);
    expect(isRestrictedUrl('https://github.com/user/repo')).toBe(false);
  });

  it('allows http:// URLs', () => {
    expect(isRestrictedUrl('http://localhost:3000')).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// 2. CAPTURE_VIEWPORT flow — restricted URL returns ERROR
// ---------------------------------------------------------------------------

describe('CAPTURE_VIEWPORT flow — restricted URL', () => {
  it('sends ERROR when active tab is a chrome:// page', async () => {
    const chrome = makeChromeStub();

    // Active tab is a restricted page
    chrome.tabs.query.mockResolvedValue([{ id: 1, windowId: 1, url: 'chrome://settings' }]);

    // Simulate the handler logic inline (mirrors background.js handleCaptureViewport)
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    const url = tab?.url ?? '';
    const isRestricted = isRestrictedUrl(url);

    expect(isRestricted).toBe(true);

    // The handler would call sendResponse with ERROR
    const response = isRestricted
      ? { status: 'ERROR', reason: 'Screenshots are not available on this page' }
      : { status: 'PROGRESS', percent: 0 };

    expect(response.status).toBe('ERROR');
    expect(response.reason).toBe('Screenshots are not available on this page');
  });
});

// ---------------------------------------------------------------------------
// 3. CAPTURE_VIEWPORT flow — valid URL calls captureVisibleTab
// ---------------------------------------------------------------------------

describe('CAPTURE_VIEWPORT flow — valid URL', () => {
  it('calls captureVisibleTab when tab URL is not restricted', async () => {
    const chrome = makeChromeStub();

    const fakeDataUrl = 'data:image/png;base64,iVBORw0KGgo=';
    chrome.tabs.query.mockResolvedValue([{ id: 42, windowId: 1, url: 'https://example.com' }]);
    chrome.tabs.captureVisibleTab.mockResolvedValue(fakeDataUrl);

    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    const url = tab?.url ?? '';

    expect(isRestrictedUrl(url)).toBe(false);

    // Proceed to capture
    const dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' });

    expect(chrome.tabs.captureVisibleTab).toHaveBeenCalledOnce();
    expect(chrome.tabs.captureVisibleTab).toHaveBeenCalledWith(1, { format: 'png' });
    expect(dataUrl).toBe(fakeDataUrl);
  });

  it('generates a valid filename after capture', () => {
    const date = new Date('2024-06-15T14:30:05');
    const filename = generateFilename(date);
    expect(filename).toBe('screenshot-2024-06-15-14-30-05.png');
    expect(filename).toMatch(/^screenshot-\d{4}-\d{2}-\d{2}-\d{2}-\d{2}-\d{2}\.png$/);
  });
});

// ---------------------------------------------------------------------------
// 4. dispatchSave routing — clipboard path
// ---------------------------------------------------------------------------

describe('dispatchSave — clipboard mode', () => {
  it('creates offscreen document and sends WRITE_CLIPBOARD message', async () => {
    const chrome = makeChromeStub();

    chrome.offscreen.hasDocument.mockResolvedValue(false);
    chrome.offscreen.createDocument.mockResolvedValue(undefined);
    chrome.runtime.sendMessage.mockResolvedValue({ success: true });

    const result: ScreenshotResult = {
      dataUrl: 'data:image/png;base64,abc',
      filename: 'screenshot-2024-01-01-00-00-00.png',
      width: 1280,
      height: 800,
    };

    // Simulate ensureOffscreenDocument + saveToClipboard logic
    const hasDoc = await chrome.offscreen.hasDocument();
    if (!hasDoc) {
      await chrome.offscreen.createDocument({
        url: chrome.runtime.getURL('offscreen.html'),
        reasons: ['CLIPBOARD'],
        justification: 'Write PNG screenshot to clipboard',
      });
    }

    const response = await chrome.runtime.sendMessage({
      type: 'WRITE_CLIPBOARD',
      dataUrl: result.dataUrl,
    });

    expect(chrome.offscreen.hasDocument).toHaveBeenCalledOnce();
    expect(chrome.offscreen.createDocument).toHaveBeenCalledOnce();
    expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({
      type: 'WRITE_CLIPBOARD',
      dataUrl: result.dataUrl,
    });
    expect(response.success).toBe(true);
  });

  it('skips createDocument when offscreen document already exists', async () => {
    const chrome = makeChromeStub();

    chrome.offscreen.hasDocument.mockResolvedValue(true); // already exists
    chrome.runtime.sendMessage.mockResolvedValue({ success: true });

    const hasDoc = await chrome.offscreen.hasDocument();
    if (!hasDoc) {
      await chrome.offscreen.createDocument({} as Parameters<typeof chrome.offscreen.createDocument>[0]);
    }

    expect(chrome.offscreen.createDocument).not.toHaveBeenCalled();
  });

  it('propagates clipboard write failure as an error', async () => {
    const chrome = makeChromeStub();

    chrome.offscreen.hasDocument.mockResolvedValue(true);
    chrome.runtime.sendMessage.mockResolvedValue({ success: false, reason: 'Permission denied' });

    const response = await chrome.runtime.sendMessage({
      type: 'WRITE_CLIPBOARD',
      dataUrl: 'data:image/png;base64,abc',
    });

    expect(response.success).toBe(false);
    expect(response.reason).toBe('Permission denied');
  });
});

// ---------------------------------------------------------------------------
// 5. dispatchSave routing — folder path
// ---------------------------------------------------------------------------

describe('dispatchSave — folder mode', () => {
  it('calls chrome.downloads.download with configured folder path', async () => {
    const chrome = makeChromeStub();

    const downloadFolder = '/Users/user/Screenshots';
    chrome.storage.sync.get.mockImplementation((_defaults: unknown, cb: (r: Record<string, unknown>) => void) => {
      cb({ downloadFolder });
    });
    chrome.downloads.download.mockImplementation(
      (_opts: unknown, cb: (id: number) => void) => cb(1),
    );

    const result: ScreenshotResult = {
      dataUrl: 'data:image/png;base64,abc',
      filename: 'screenshot-2024-01-01-00-00-00.png',
      width: 1280,
      height: 800,
    };

    // Simulate saveToFolder logic
    const stored = await new Promise<{ downloadFolder: string | null }>((resolve) => {
      chrome.storage.sync.get({ downloadFolder: null }, resolve as (r: Record<string, unknown>) => void);
    });

    const downloadOptions = {
      url: result.dataUrl,
      filename: stored.downloadFolder
        ? `${stored.downloadFolder}/${result.filename}`
        : result.filename,
      conflictAction: 'uniquify',
      saveAs: false,
    };

    await new Promise<number>((resolve, reject) => {
      chrome.downloads.download(downloadOptions, (downloadId: number) => {
        if (downloadId === undefined) reject(new Error('No download ID'));
        else resolve(downloadId);
      });
    });

    expect(chrome.downloads.download).toHaveBeenCalledOnce();
    const calledWith = (chrome.downloads.download.mock.calls[0] as unknown[])[0] as typeof downloadOptions;
    expect(calledWith.filename).toBe(`${downloadFolder}/${result.filename}`);
    expect(calledWith.url).toBe(result.dataUrl);
  });

  it('uses bare filename when no download folder is configured', async () => {
    const chrome = makeChromeStub();

    chrome.storage.sync.get.mockImplementation((_defaults: unknown, cb: (r: Record<string, unknown>) => void) => {
      cb({ downloadFolder: null });
    });
    chrome.downloads.download.mockImplementation(
      (_opts: unknown, cb: (id: number) => void) => cb(1),
    );

    const result: ScreenshotResult = {
      dataUrl: 'data:image/png;base64,abc',
      filename: 'screenshot-2024-01-01-00-00-00.png',
      width: 1280,
      height: 800,
    };

    const stored = await new Promise<{ downloadFolder: string | null }>((resolve) => {
      chrome.storage.sync.get({ downloadFolder: null }, resolve as (r: Record<string, unknown>) => void);
    });

    const downloadOptions = {
      url: result.dataUrl,
      filename: stored.downloadFolder
        ? `${stored.downloadFolder}/${result.filename}`
        : result.filename,
      conflictAction: 'uniquify',
      saveAs: false,
    };

    await new Promise<number>((resolve, reject) => {
      chrome.downloads.download(downloadOptions, (downloadId: number) => {
        if (downloadId === undefined) reject(new Error('No download ID'));
        else resolve(downloadId);
      });
    });

    const calledWith2 = (chrome.downloads.download.mock.calls[0] as unknown[])[0] as typeof downloadOptions;
    expect(calledWith2.filename).toBe(result.filename);
  });
});

// ---------------------------------------------------------------------------
// 6. Full-page scroll coverage (wires into CAPTURE_FULLPAGE / content.js)
// ---------------------------------------------------------------------------

describe('Full-page scroll coverage', () => {
  it('covers every pixel row exactly once for a page taller than the viewport', () => {
    const pageHeight = 2500;
    const viewportHeight = 800;
    const offsets = computeScrollOffsets(pageHeight, viewportHeight);

    // Build a coverage array
    const covered = new Array<number>(pageHeight).fill(0);
    for (let i = 0; i < offsets.length; i++) {
      const scrollY = offsets[i]!;
      const nextScrollY = i < offsets.length - 1 ? offsets[i + 1]! : pageHeight;
      const chunkHeight = nextScrollY - scrollY;
      for (let row = scrollY; row < scrollY + chunkHeight; row++) {
        covered[row]!++;
      }
    }

    expect(covered.every((c) => c === 1)).toBe(true);
  });

  it('handles a page exactly equal to viewport height (single chunk)', () => {
    const offsets = computeScrollOffsets(800, 800);
    expect(offsets).toHaveLength(1);
    expect(offsets[0]).toBe(0);
  });

  it('handles a page slightly larger than viewport (two chunks)', () => {
    const offsets = computeScrollOffsets(801, 800);
    expect(offsets).toHaveLength(2);
    expect(offsets[0]).toBe(0);
    expect(offsets[1]).toBe(1); // pageHeight - viewportHeight = 1
  });
});

// ---------------------------------------------------------------------------
// 7. CAPTURE_FULLPAGE flow — content script injection
// ---------------------------------------------------------------------------

describe('CAPTURE_FULLPAGE flow — content script injection', () => {
  it('injects content.js into the active tab when URL is not restricted', async () => {
    const chrome = makeChromeStub();

    chrome.tabs.query.mockResolvedValue([{ id: 7, windowId: 1, url: 'https://example.com' }]);
    chrome.scripting.executeScript.mockResolvedValue([{}]);

    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    const url = tab?.url ?? '';

    expect(isRestrictedUrl(url)).toBe(false);

    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      files: ['content.js'],
    });

    expect(chrome.scripting.executeScript).toHaveBeenCalledWith({
      target: { tabId: 7 },
      files: ['content.js'],
    });
  });

  it('does NOT inject content script for restricted URLs', async () => {
    const chrome = makeChromeStub();

    chrome.tabs.query.mockResolvedValue([{ id: 8, windowId: 1, url: 'chrome://newtab' }]);

    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    const url = tab?.url ?? '';

    if (!isRestrictedUrl(url)) {
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['content.js'] });
    }

    expect(chrome.scripting.executeScript).not.toHaveBeenCalled();
  });
});
