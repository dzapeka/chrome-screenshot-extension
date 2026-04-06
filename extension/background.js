// Background Service Worker (MV3)

/**
 * @typedef {'viewport' | 'fullpage'} CaptureMode
 * @typedef {'clipboard' | 'folder'} SaveMode
 */

// ---------------------------------------------------------------------------
// Command / action listeners
// ---------------------------------------------------------------------------

chrome.commands.onCommand.addListener((command) => {
  if (command === 'activate-screenshot') {
    chrome.action.openPopup();
  }
});

chrome.action.onClicked.addListener((_tab) => {
  chrome.action.openPopup();
});

// ---------------------------------------------------------------------------
// Message router
// ---------------------------------------------------------------------------

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  switch (message.type) {
    case 'CAPTURE_VIEWPORT':
      handleCaptureViewport(message, sender, sendResponse);
      return true;
    case 'CAPTURE_FULLPAGE':
      handleCaptureFullPage(message, sender, sendResponse);
      return true;
    case 'CANCEL_CAPTURE':
      sendResponse({ status: 'SUCCESS' });
      return false;
    default:
      return false;
  }
});

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** @param {string} url @returns {boolean} */
function isRestrictedUrl(url) {
  return url.startsWith('chrome://') || url.startsWith('chrome-extension://');
}

/** @param {Date} date @returns {string} */
function generateFilename(date) {
  const pad = (n) => String(n).padStart(2, '0');
  return `screenshot-${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}-${pad(date.getHours())}-${pad(date.getMinutes())}-${pad(date.getSeconds())}.png`;
}

// ---------------------------------------------------------------------------
// Clipboard save — runs in the active tab context (has document focus)
// ---------------------------------------------------------------------------

/**
 * Writes a PNG data URL to the clipboard by injecting a script into the
 * active tab. The tab's document is focused, so clipboard.write works.
 * @param {number} tabId
 * @param {string} dataUrl
 */
async function writeClipboardInTab(tabId, dataUrl) {
  const results = await chrome.scripting.executeScript({
    target: { tabId },
    world: 'MAIN',
    func: async (pngDataUrl) => {
      try {
        const res = await fetch(pngDataUrl);
        const blob = await res.blob();
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
        return { success: true };
      } catch (e) {
        return { success: false, reason: e instanceof Error ? e.message : String(e) };
      }
    },
    args: [dataUrl],
  });

  const result = results?.[0]?.result;
  if (!result?.success) {
    throw new Error(result?.reason ?? 'Clipboard write failed');
  }
}

// ---------------------------------------------------------------------------
// Folder save — uses offscreen doc for blob URL creation
// ---------------------------------------------------------------------------

const OFFSCREEN_URL = chrome.runtime.getURL('offscreen.html');

async function ensureOffscreenDocument() {
  if (!(await chrome.offscreen.hasDocument())) {
    await chrome.offscreen.createDocument({
      url: OFFSCREEN_URL,
      reasons: ['BLOBS'],
      justification: 'Create blob URL for chrome.downloads',
    });
  }
}

/** @param {{ dataUrl: string; filename: string }} result */
async function saveToFolder(result) {
  const stored = await new Promise((resolve) => {
    chrome.storage.sync.get({ downloadFolder: null }, resolve);
  });

  const filename = stored.downloadFolder
    ? `${stored.downloadFolder}/${result.filename}`
    : result.filename;

  await ensureOffscreenDocument();
  const blobResponse = await chrome.runtime.sendMessage({
    type: 'CREATE_BLOB_URL',
    dataUrl: result.dataUrl,
  });

  if (!blobResponse?.success) {
    throw new Error(blobResponse?.reason ?? 'Failed to create blob URL');
  }

  await new Promise((resolve, reject) => {
    chrome.downloads.download(
      { url: blobResponse.blobUrl, filename, conflictAction: 'uniquify', saveAs: false },
      (downloadId) => {
        if (chrome.runtime.lastError) reject(new Error(chrome.runtime.lastError.message));
        else if (downloadId === undefined) reject(new Error('Download failed'));
        else resolve(downloadId);
      },
    );
  });
}

// ---------------------------------------------------------------------------
// Viewport capture
// ---------------------------------------------------------------------------

function handleCaptureViewport(message, _sender, sendResponse) {
  (async () => {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });

    if (!tab?.id) {
      sendResponse({ status: 'ERROR', reason: 'No active tab found' });
      return;
    }
    if (isRestrictedUrl(tab.url ?? '')) {
      sendResponse({ status: 'ERROR', reason: 'Screenshots are not available on this page' });
      return;
    }

    sendResponse({ status: 'PROGRESS', percent: 0 });

    try {
      const dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' });
      const filename = generateFilename(new Date());

      if (message.saveMode === 'clipboard') {
        await writeClipboardInTab(tab.id, dataUrl);
      } else {
        await saveToFolder({ dataUrl, filename });
      }

      chrome.runtime.sendMessage({ status: 'SUCCESS', filename }).catch(() => {});
    } catch (err) {
      chrome.runtime.sendMessage({
        status: 'ERROR',
        reason: err instanceof Error ? err.message : String(err),
      }).catch(() => {});
    }
  })();
  return true;
}

// ---------------------------------------------------------------------------
// Full-page capture via chrome.debugger + Page.getLayoutMetrics
// ---------------------------------------------------------------------------

function handleCaptureFullPage(message, _sender, sendResponse) {
  (async () => {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });

    if (!tab?.id) {
      sendResponse({ status: 'ERROR', reason: 'No active tab found' });
      return;
    }
    if (isRestrictedUrl(tab.url ?? '')) {
      sendResponse({ status: 'ERROR', reason: 'Screenshots are not available on this page' });
      return;
    }

    sendResponse({ status: 'PROGRESS', percent: 0 });

    const tabId = tab.id;

    try {
      await chrome.debugger.attach({ tabId }, '1.3');
      chrome.runtime.sendMessage({ status: 'PROGRESS', percent: 20 }).catch(() => {});

      // Get exact page dimensions to avoid repeating content
      const metrics = /** @type {{ contentSize: { width: number; height: number }; cssLayoutViewport: { clientWidth: number; clientHeight: number } }} */ (
        await chrome.debugger.sendCommand({ tabId }, 'Page.getLayoutMetrics')
      );

      const width = Math.ceil(metrics.contentSize.width);
      const height = Math.ceil(metrics.contentSize.height);
      const viewportWidth = metrics.cssLayoutViewport.clientWidth;
      const viewportHeight = metrics.cssLayoutViewport.clientHeight;

      // Set device metrics to full page size so capture covers everything
      await chrome.debugger.sendCommand({ tabId }, 'Emulation.setDeviceMetricsOverride', {
        width,
        height,
        deviceScaleFactor: 1,
        mobile: false,
      });

      // Wait for the browser to re-render at the new dimensions before capturing.
      // Without this delay, captureScreenshot may still see the old viewport size
      // and produce a repeated/tiled image instead of the full page.
      await new Promise((r) => setTimeout(r, 300));

      chrome.runtime.sendMessage({ status: 'PROGRESS', percent: 50 }).catch(() => {});

      const result = /** @type {{ data: string }} */ (
        await chrome.debugger.sendCommand({ tabId }, 'Page.captureScreenshot', {
          format: 'png',
          captureBeyondViewport: true,
        })
      );

      // Restore original viewport
      await chrome.debugger.sendCommand({ tabId }, 'Emulation.setDeviceMetricsOverride', {
        width: viewportWidth,
        height: viewportHeight,
        deviceScaleFactor: 1,
        mobile: false,
      });
      await chrome.debugger.sendCommand({ tabId }, 'Emulation.clearDeviceMetricsOverride');
      await chrome.debugger.detach({ tabId });

      chrome.runtime.sendMessage({ status: 'PROGRESS', percent: 80 }).catch(() => {});

      const dataUrl = `data:image/png;base64,${result.data}`;
      const filename = generateFilename(new Date());

      if (message.saveMode === 'clipboard') {
        await writeClipboardInTab(tabId, dataUrl);
      } else {
        await saveToFolder({ dataUrl, filename });
      }

      chrome.runtime.sendMessage({ status: 'SUCCESS', filename }).catch(() => {});
    } catch (err) {
      chrome.debugger.detach({ tabId }).catch(() => {});
      chrome.runtime.sendMessage({
        status: 'ERROR',
        reason: err instanceof Error ? err.message : String(err),
      }).catch(() => {});
    }
  })();
  return true;
}
