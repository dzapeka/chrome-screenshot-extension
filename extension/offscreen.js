// Offscreen document for clipboard writes.
// MV3 service workers cannot access the Clipboard API directly, so this
// document acts as a thin bridge: it receives a PNG data URL, converts it
// to a Blob, and writes it to the system clipboard.

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message.type !== 'WRITE_CLIPBOARD') {
    return false;
  }

  writeToClipboard(message.dataUrl)
    .then(() => sendResponse({ success: true }))
    .catch((err) => sendResponse({ success: false, reason: err.message ?? String(err) }));

  // Return true to keep the message channel open for the async response.
  return true;
});

/**
 * Converts a PNG data URL to a Blob and writes it to the clipboard.
 * @param {string} dataUrl - A PNG data URL (data:image/png;base64,...)
 * @returns {Promise<void>}
 */
async function writeToClipboard(dataUrl) {
  const response = await fetch(dataUrl);
  const blob = await response.blob();
  await navigator.clipboard.write([
    new ClipboardItem({ 'image/png': blob }),
  ]);
}
