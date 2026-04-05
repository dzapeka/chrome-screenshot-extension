// Background Service Worker (MV3)
// Orchestrates capture and save operations, handles shortcut commands.

/**
 * @typedef {'viewport' | 'fullpage'} CaptureMode
 * @typedef {'clipboard' | 'folder'} SaveMode
 */

/**
 * @typedef {Object} ChunkData
 * @property {number} index
 * @property {string} dataUrl
 * @property {number} scrollY
 */

/**
 * @typedef {Object} CaptureSession
 * @property {number} tabId
 * @property {CaptureMode} captureMode
 * @property {SaveMode} saveMode
 * @property {ChunkData[]} chunks
 * @property {number} totalChunks
 * @property {number} startedAt
 * @property {ReturnType<typeof setTimeout>} timeoutHandle
 * @property {number} popupTabId
 */

/** @type {CaptureSession | null} */
let captureSession = null;

// ---------------------------------------------------------------------------
// Command listener — keyboard shortcut opens the popup
// ---------------------------------------------------------------------------

chrome.commands.onCommand.addListener((command) => {
  if (command === 'activate-screenshot') {
    chrome.action.openPopup();
  }
});

// ---------------------------------------------------------------------------
// Action click listener — toolbar icon click opens the popup
// ---------------------------------------------------------------------------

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
      handleCancelCapture(sendResponse);
      return false;

    case 'CHUNK_READY':
      handleChunkReady(message, sender, sendResponse);
      return true;

    case 'STITCH':
      handleStitch(message, sender, sendResponse);
      return true;

    default:
      return false;
  }
});

// ---------------------------------------------------------------------------
// Inlined helpers (cannot import from src/ in extension service worker context)
// ---------------------------------------------------------------------------

/**
 * Checks whether a URL is restricted (chrome:// or chrome-extension://).
 * @param {string} url
 * @returns {boolean}
 */
function isRestrictedUrl(url) {
  return url.startsWith('chrome://') || url.startsWith('chrome-extension://');
}

/**
 * Generates a screenshot filename based on the given date.
 * Format: screenshot-YYYY-MM-DD-HH-mm-ss.png
 * @param {Date} date
 * @returns {string}
 */
function generateFilename(date) {
  const pad = (n) => String(n).padStart(2, '0');
  const year = date.getFullYear();
  const month = pad(date.getMonth() + 1);
  const day = pad(date.getDate());
  const hours = pad(date.getHours());
  const minutes = pad(date.getMinutes());
  const seconds = pad(date.getSeconds());
  return `screenshot-${year}-${month}-${day}-${hours}-${minutes}-${seconds}.png`;
}

/**
 * Computes scroll offsets for full-page capture.
 * Inlined from src/utils.js.
 * @param {number} pageHeight
 * @param {number} viewportHeight
 * @returns {number[]}
 */
function computeScrollOffsets(pageHeight, viewportHeight) {
  const offsets = [];
  let scrollY = 0;
  while (scrollY + viewportHeight < pageHeight) {
    offsets.push(scrollY);
    scrollY += viewportHeight;
  }
  const lastOffset = pageHeight - viewportHeight;
  if (offsets.length === 0 || offsets[offsets.length - 1] !== lastOffset) {
    offsets.push(lastOffset);
  }
  return offsets;
}

// ---------------------------------------------------------------------------
// Save dispatcher — task 7.6
// ---------------------------------------------------------------------------

/** @type {string} Offscreen document URL for clipboard writes */
const OFFSCREEN_URL = chrome.runtime.getURL('offscreen.html');

/**
 * Ensures the offscreen document exists, creating it if necessary.
 * @returns {Promise<void>}
 */
async function ensureOffscreenDocument() {
  const existing = await chrome.offscreen.hasDocument();
  if (!existing) {
    await chrome.offscreen.createDocument({
      url: OFFSCREEN_URL,
      reasons: ['CLIPBOARD'],
      justification: 'Write PNG screenshot to clipboard',
    });
  }
}

/**
 * Saves the screenshot to the clipboard via the offscreen document.
 * @param {{ dataUrl: string }} result
 * @returns {Promise<void>}
 */
async function saveToClipboard(result) {
  await ensureOffscreenDocument();
  const response = await chrome.runtime.sendMessage({
    type: 'WRITE_CLIPBOARD',
    dataUrl: result.dataUrl,
  });
  if (!response?.success) {
    throw new Error(response?.reason ?? 'Clipboard write failed');
  }
}

/**
 * Saves the screenshot to a folder via chrome.downloads.
 * Falls back to the browser default downloads folder if no folder is configured.
 * @param {{ dataUrl: string; filename: string }} result
 * @returns {Promise<void>}
 */
async function saveToFolder(result) {
  // Read configured download folder from storage
  const stored = await new Promise((resolve) => {
    chrome.storage.sync.get({ downloadFolder: null }, resolve);
  });

  /** @type {string | undefined} */
  const conflictAction = 'uniquify';
  const downloadOptions = {
    url: result.dataUrl,
    filename: stored.downloadFolder
      ? `${stored.downloadFolder}/${result.filename}`
      : result.filename,
    conflictAction,
    saveAs: false,
  };

  await new Promise((resolve, reject) => {
    chrome.downloads.download(downloadOptions, (downloadId) => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
      } else if (downloadId === undefined) {
        reject(new Error('Download failed: no download ID returned'));
      } else {
        resolve(downloadId);
      }
    });
  });
}

/**
 * Dispatches a completed screenshot to the appropriate save handler.
 * @param {{ dataUrl: string; filename: string; width: number; height: number }} result
 * @param {SaveMode} saveMode
 * @returns {Promise<void>}
 */
async function dispatchSave(result, saveMode) {
  if (saveMode === 'clipboard') {
    await saveToClipboard(result);
  } else {
    await saveToFolder(result);
  }
}

// ---------------------------------------------------------------------------
// Handlers
// ---------------------------------------------------------------------------

/**
 * Handles CAPTURE_VIEWPORT messages from the popup.
 * @param {{ type: 'CAPTURE_VIEWPORT'; saveMode: SaveMode }} message
 * @param {chrome.runtime.MessageSender} _sender
 * @param {(response: object) => void} sendResponse
 */
function handleCaptureViewport(message, _sender, sendResponse) {
  (async () => {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });

    if (!tab || !tab.id) {
      sendResponse({ status: 'ERROR', reason: 'No active tab found' });
      return;
    }

    const url = tab.url ?? '';
    if (isRestrictedUrl(url)) {
      sendResponse({ status: 'ERROR', reason: 'Screenshots are not available on this page' });
      return;
    }

    sendResponse({ status: 'PROGRESS', percent: 0 });

    try {
      const dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' });

      const response = await fetch(dataUrl);
      const blob = await response.blob();
      const bitmap = await createImageBitmap(blob);
      const width = bitmap.width;
      const height = bitmap.height;
      bitmap.close();

      const filename = generateFilename(new Date());
      const result = { dataUrl, filename, width, height };

      await dispatchSave(result, message.saveMode);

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

/**
 * Handles CAPTURE_FULLPAGE messages from the popup.
 * @param {{ type: 'CAPTURE_FULLPAGE'; saveMode: SaveMode }} message
 * @param {chrome.runtime.MessageSender} _sender
 * @param {(response: object) => void} sendResponse
 */
function handleCaptureFullPage(message, _sender, sendResponse) {
  (async () => {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });

    if (!tab || !tab.id) {
      sendResponse({ status: 'ERROR', reason: 'No active tab found' });
      return;
    }

    const url = tab.url ?? '';
    if (isRestrictedUrl(url)) {
      sendResponse({ status: 'ERROR', reason: 'Screenshots are not available on this page' });
      return;
    }

    sendResponse({ status: 'PROGRESS', percent: 0 });

    // Set up capture session
    const timeoutHandle = setTimeout(() => {
      if (captureSession) {
        captureSession = null;
        chrome.runtime.sendMessage({ status: 'TIMEOUT' }).catch(() => {});
      }
    }, 30000);

    captureSession = {
      tabId: tab.id,
      captureMode: 'fullpage',
      saveMode: message.saveMode,
      chunks: [],
      totalChunks: 0,
      startedAt: Date.now(),
      timeoutHandle,
      popupTabId: _sender?.tab?.id ?? -1,
    };

    try {
      // Inject content script
      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        files: ['content.js'],
      });
    } catch (err) {
      clearTimeout(timeoutHandle);
      captureSession = null;
      chrome.runtime.sendMessage({
        status: 'ERROR',
        reason: err instanceof Error ? err.message : String(err),
      }).catch(() => {});
    }
  })();

  return true;
}

/**
 * Handles CANCEL_CAPTURE messages from the popup.
 * @param {(response: object) => void} sendResponse
 */
function handleCancelCapture(sendResponse) {
  if (captureSession) {
    clearTimeout(captureSession.timeoutHandle);
    captureSession = null;
  }
  sendResponse({ status: 'SUCCESS' });
}

/**
 * Handles CHUNK_READY messages from the content script.
 * Called when the content script has scrolled to a position and is ready for capture.
 * @param {{ type: 'CHUNK_READY'; index: number; total: number; scrollY: number; viewportHeight: number; pageHeight: number }} message
 * @param {chrome.runtime.MessageSender} _sender
 * @param {(response: object) => void} sendResponse
 */
function handleChunkReady(message, _sender, sendResponse) {
  if (!captureSession) {
    sendResponse({ type: 'NEXT' });
    return;
  }

  captureSession.totalChunks = message.total;

  (async () => {
    try {
      const dataUrl = await chrome.tabs.captureVisibleTab({ format: 'png' });
      captureSession.chunks.push({
        index: message.index,
        dataUrl,
        scrollY: message.scrollY,
      });

      const percent = Math.round(((message.index + 1) / message.total) * 80);
      chrome.runtime.sendMessage({ status: 'PROGRESS', percent }).catch(() => {});

      sendResponse({ type: 'NEXT' });
    } catch (err) {
      sendResponse({ type: 'NEXT', error: err instanceof Error ? err.message : String(err) });
    }
  })();
}

/**
 * Handles STITCH messages from the content script.
 * Called after all chunks have been captured.
 * @param {{ type: 'STITCH'; total: number; pageHeight: number; viewportHeight: number; fixedRects: Array<{top: number; left: number; width: number; height: number}> }} message
 * @param {chrome.runtime.MessageSender} _sender
 * @param {(response: object) => void} sendResponse
 */
function handleStitch(message, _sender, sendResponse) {
  if (!captureSession) {
    sendResponse({ status: 'ERROR', reason: 'No active capture session' });
    return;
  }

  const session = captureSession;
  captureSession = null;
  clearTimeout(session.timeoutHandle);

  (async () => {
    try {
      const result = await stitchChunks(session.chunks, message.pageHeight, message.viewportHeight, message.fixedRects);
      await dispatchSave(result, session.saveMode);
      chrome.runtime.sendMessage({ status: 'SUCCESS', filename: result.filename }).catch(() => {});
      sendResponse({ status: 'SUCCESS' });
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      chrome.runtime.sendMessage({ status: 'ERROR', reason }).catch(() => {});
      sendResponse({ status: 'ERROR', reason });
    }
  })();
}

/**
 * Stitches captured chunks into a single image using OffscreenCanvas.
 * Fixed-position elements are painted only from the first chunk to avoid duplication.
 * @param {ChunkData[]} chunks
 * @param {number} pageHeight
 * @param {number} viewportHeight
 * @param {Array<{top: number; left: number; width: number; height: number}>} fixedRects
 * @returns {Promise<{ dataUrl: string; filename: string; width: number; height: number }>}
 */
async function stitchChunks(chunks, pageHeight, viewportHeight, fixedRects) {
  // Sort chunks by index to ensure correct order
  const sorted = [...chunks].sort((a, b) => a.index - b.index);

  // Load all bitmaps
  const bitmaps = await Promise.all(
    sorted.map(async (chunk) => {
      const response = await fetch(chunk.dataUrl);
      const blob = await response.blob();
      return createImageBitmap(blob);
    })
  );

  const width = bitmaps[0].width;
  const canvas = new OffscreenCanvas(width, pageHeight);
  const ctx = canvas.getContext('2d');

  const offsets = computeScrollOffsets(pageHeight, viewportHeight);

  for (let i = 0; i < sorted.length; i++) {
    const bitmap = bitmaps[i];
    const scrollY = offsets[i];
    const nextScrollY = i < offsets.length - 1 ? offsets[i + 1] : pageHeight;
    const chunkHeight = nextScrollY - scrollY;

    // Draw the non-fixed portion of this chunk
    ctx.drawImage(bitmap, 0, 0, width, chunkHeight, 0, scrollY, width, chunkHeight);

    // For the first chunk, paint fixed elements; for subsequent chunks, mask them out
    if (i === 0) {
      // Paint fixed elements from the first chunk at their viewport positions
      for (const rect of fixedRects) {
        ctx.drawImage(
          bitmap,
          rect.left, rect.top, rect.width, rect.height,
          rect.left, rect.top, rect.width, rect.height
        );
      }
    } else {
      // Mask fixed element regions in subsequent chunks (clear them)
      for (const rect of fixedRects) {
        ctx.clearRect(rect.left, scrollY + rect.top, rect.width, rect.height);
      }
    }

    bitmap.close();
  }

  const blob = await canvas.convertToBlob({ type: 'image/png' });
  const dataUrl = await blobToDataUrl(blob);
  const filename = generateFilename(new Date());

  return { dataUrl, filename, width, height: pageHeight };
}

/**
 * Converts a Blob to a data URL.
 * @param {Blob} blob
 * @returns {Promise<string>}
 */
function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(/** @type {string} */ (reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}
