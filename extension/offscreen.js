// Offscreen document — creates blob URLs for chrome.downloads.
// Clipboard writes are now handled directly in the active tab via scripting.executeScript.

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message.type === 'CREATE_BLOB_URL') {
    createBlobUrl(message.dataUrl)
      .then((blobUrl) => sendResponse({ success: true, blobUrl }))
      .catch((err) => sendResponse({ success: false, reason: err.message ?? String(err) }));
    return true;
  }
  return false;
});

/**
 * Converts a data URL to a blob URL.
 * Service workers cannot call URL.createObjectURL, so this runs in the offscreen doc.
 * @param {string} dataUrl
 * @returns {Promise<string>}
 */
async function createBlobUrl(dataUrl) {
  const response = await fetch(dataUrl);
  const blob = await response.blob();
  return URL.createObjectURL(blob);
}
