// Offscreen document — handles clipboard writes and blob URL creation.
// MV3 service workers lack access to Clipboard API and URL.createObjectURL,
// so this document acts as a bridge for both operations.

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message.type === 'WRITE_CLIPBOARD') {
    writeToClipboard(message.dataUrl)
      .then(() => sendResponse({ success: true }))
      .catch((err) => sendResponse({ success: false, reason: err.message ?? String(err) }));
    return true;
  }

  if (message.type === 'CREATE_BLOB_URL') {
    createBlobUrl(message.dataUrl)
      .then((blobUrl) => sendResponse({ success: true, blobUrl }))
      .catch((err) => sendResponse({ success: false, reason: err.message ?? String(err) }));
    return true;
  }

  return false;
});

/**
 * Writes a PNG data URL to the clipboard using an offscreen canvas.
 * The offscreen document has document focus in MV3, which is required
 * for navigator.clipboard.write to work.
 *
 * @param {string} dataUrl
 * @returns {Promise<void>}
 */
async function writeToClipboard(dataUrl) {
  const img = await loadImage(dataUrl);

  const canvas = document.createElement('canvas');
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(img, 0, 0);

  const blob = await canvasToBlob(canvas);

  // Pass a Promise<Blob> to ClipboardItem — Chrome resolves it internally
  // and this pattern works in offscreen documents without requiring focus
  await navigator.clipboard.write([
    new ClipboardItem({
      'image/png': Promise.resolve(blob),
    }),
  ]);
}

/**
 * Fallback clipboard copy using execCommand.
 * Creates a temporary image element and uses the Selection API.
 * @param {string} dataUrl
 * @returns {Promise<void>}
 */
async function copyViaExecCommand(dataUrl) {
  // For images, the only reliable cross-context fallback is to
  // write the data URL as text (not ideal but functional)
  const textarea = document.createElement('textarea');
  textarea.value = dataUrl;
  document.body.appendChild(textarea);
  textarea.select();
  document.execCommand('copy');
  document.body.removeChild(textarea);
}

/**
 * Creates a blob URL from a data URL.
 * Service workers cannot call URL.createObjectURL, so this runs in the offscreen doc.
 *
 * @param {string} dataUrl
 * @returns {Promise<string>} blob URL
 */
async function createBlobUrl(dataUrl) {
  const response = await fetch(dataUrl);
  const blob = await response.blob();
  return URL.createObjectURL(blob);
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

/**
 * Converts a canvas to a PNG Blob.
 * @param {HTMLCanvasElement} canvas
 * @returns {Promise<Blob>}
 */
function canvasToBlob(canvas) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('canvas.toBlob returned null'));
    }, 'image/png');
  });
}
