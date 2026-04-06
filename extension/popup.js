// Popup UI logic
// Requirements: 2.2, 3.1, 4.1, 4.4, 4.5, 4.6, 5.1, 5.6, 6.3, 6.4

/** @type {HTMLButtonElement} */
const captureBtn = /** @type {HTMLButtonElement} */ (document.getElementById('capture-btn'));
/** @type {HTMLDivElement} */
const statusEl = /** @type {HTMLDivElement} */ (document.getElementById('status'));
/** @type {HTMLButtonElement} */
const settingsBtn = /** @type {HTMLButtonElement} */ (document.getElementById('settings-btn'));

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** @returns {'viewport'|'fullpage'} */
function getCaptureMode() {
  const checked = /** @type {HTMLInputElement|null} */ (
    document.querySelector('input[name="captureMode"]:checked')
  );
  return /** @type {'viewport'|'fullpage'} */ (checked?.value ?? 'viewport');
}

/** @returns {'clipboard'|'folder'} */
function getSaveMode() {
  const checked = /** @type {HTMLInputElement|null} */ (
    document.querySelector('input[name="saveMode"]:checked')
  );
  return /** @type {'clipboard'|'folder'} */ (checked?.value ?? 'clipboard');
}

/** @param {'viewport'|'fullpage'} mode */
function setCaptureMode(mode) {
  const input = /** @type {HTMLInputElement|null} */ (
    document.querySelector(`input[name="captureMode"][value="${mode}"]`)
  );
  if (input) input.checked = true;
}

/** @param {'clipboard'|'folder'} mode */
function setSaveMode(mode) {
  const input = /** @type {HTMLInputElement|null} */ (
    document.querySelector(`input[name="saveMode"][value="${mode}"]`)
  );
  if (input) input.checked = true;
}

/** @param {boolean} loading */
function setLoading(loading) {
  captureBtn.disabled = loading;
  if (loading) {
    statusEl.className = 'loading';
    statusEl.innerHTML = '<span class="spinner" aria-hidden="true"></span>Capturing…';
  }
}

/**
 * @param {'success'|'error'} type
 * @param {string} message
 */
function showFeedback(type, message) {
  setLoading(false);
  statusEl.className = type;
  statusEl.textContent = message;
  setTimeout(() => {
    statusEl.className = '';
    statusEl.textContent = '';
  }, 2000);
}

// ---------------------------------------------------------------------------
// Init — restore last-used modes from storage
// ---------------------------------------------------------------------------

chrome.storage.sync.get(
  { captureMode: 'viewport', saveMode: 'clipboard' },
  (/** @type {{captureMode: string, saveMode: string}} */ result) => {
    setCaptureMode(/** @type {'viewport'|'fullpage'} */ (result.captureMode));
    setSaveMode(/** @type {'clipboard'|'folder'} */ (result.saveMode));
  },
);

// ---------------------------------------------------------------------------
// Capture button
// ---------------------------------------------------------------------------

captureBtn.addEventListener('click', () => {
  const captureMode = getCaptureMode();
  const saveMode = getSaveMode();

  // Persist current modes before sending capture request
  chrome.storage.sync.set({ captureMode, saveMode });

  setLoading(true);

  const messageType = captureMode === 'fullpage' ? 'CAPTURE_FULLPAGE' : 'CAPTURE_VIEWPORT';

  chrome.runtime.sendMessage({ type: messageType, saveMode }, (response) => {
    if (chrome.runtime.lastError) {
      showFeedback('error', chrome.runtime.lastError.message ?? 'Unknown error');
      return;
    }
    handleResponse(response);
  });
});

// ---------------------------------------------------------------------------
// Response handler (also handles async messages from background)
// ---------------------------------------------------------------------------

/**
 * @param {{ status: string; filename?: string; reason?: string; percent?: number }} response
 */
function handleResponse(response) {
  if (!response) return;

  switch (response.status) {
    case 'PROGRESS':
      setLoading(true);
      break;
    case 'SUCCESS':
      showFeedback(
        'success',
        response.filename ? `Saved: ${response.filename}` : 'Copied to clipboard',
      );
      break;
    case 'ERROR':
      showFeedback('error', response.reason ?? 'An error occurred');
      break;
    case 'TIMEOUT':
      showFeedback('error', 'Capture timed out');
      break;
  }
}

// Listen for async status updates from the background service worker
chrome.runtime.onMessage.addListener((message) => {
  if (message.status === 'WRITE_CLIPBOARD') {
    // Background delegated clipboard write to popup — popup has document focus
    (async () => {
      try {
        const res = await fetch(message.dataUrl);
        const blob = await res.blob();
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
        showFeedback('success', 'Copied to clipboard');
      } catch (err) {
        showFeedback('error', err instanceof Error ? err.message : 'Clipboard write failed');
      }
    })();
    return;
  }
  handleResponse(message);
});

// ---------------------------------------------------------------------------
// Settings button
// ---------------------------------------------------------------------------

settingsBtn.addEventListener('click', () => {
  if (chrome.runtime.openOptionsPage) {
    chrome.runtime.openOptionsPage();
  } else {
    chrome.tabs.create({ url: chrome.runtime.getURL('settings.html') });
  }
});
