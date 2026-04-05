// Offscreen document for clipboard writes.
// MV3 service workers cannot access the Clipboard API directly.
// This document receives a PNG data URL and writes it to the clipboard.

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message.type !== 'WRITE_CLIPBOARD') {
    return false;
  }

  writeToClipboard(message.dataUrl)
    .then(() => sendResponse({ success: true }))
    .catch((err) => sendResponse({ success: false, reason: err.message ?? String(err) }));

  return true;
});

/**
 * Writes a PNG data URL to the clipboard.
 * Uses ClipboardItem with a focused document workaround for MV3 offscreen docs.
 *
 * @param {string} dataUrl
 * @returns {Promise<void>}
 */
async function writeToClipboard(dataUrl) {
  // Load image to get dimensions
  const img = await loadImage(dataUrl);

  // Draw onto an offscreen canvas
  const canvas = document.createElement('canvas');
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(img, 0, 0);

  // Convert canvas to blob
  const blob = await new Promise((resolve, reject) => {
    canvas.toBlob((b) => {
      if (b) resolve(b);
      else reject(new Error('canvas.toBlob returned null'));
    }, 'image/png');
  });

  // Write to clipboard — offscreen document has document focus by design in MV3
  await navigator.clipboard.write([
    new ClipboardItem({ 'image/png': blob }),
  ]);
}

/**
 * Loads a data URL into an HTMLImageElement.
 * @param {string} dataUrl
 * @returns {Promise<HTMLImageElement>}
 */
function loadImage(dataUrl) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Failed to load image'));
    img.src = dataUrl;
  });
}
