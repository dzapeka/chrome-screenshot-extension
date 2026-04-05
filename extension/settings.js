// Settings page logic
// Requirements: 5.1, 5.2, 5.3, 5.4

/** @type {HTMLDivElement} */
const folderPathEl = /** @type {HTMLDivElement} */ (document.getElementById('folder-path'));
/** @type {HTMLButtonElement} */
const chooseBtn = /** @type {HTMLButtonElement} */ (document.getElementById('choose-btn'));
/** @type {HTMLButtonElement} */
const clearBtn = /** @type {HTMLButtonElement} */ (document.getElementById('clear-btn'));
/** @type {HTMLDivElement} */
const statusEl = /** @type {HTMLDivElement} */ (document.getElementById('status'));

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** @param {string|null} path */
function displayFolder(path) {
  if (path) {
    folderPathEl.textContent = path;
    folderPathEl.title = path;
    folderPathEl.style.color = '#1a1a1a';
  } else {
    folderPathEl.textContent = 'Browser default';
    folderPathEl.title = '';
    folderPathEl.style.color = '#6b7280';
  }
}

/**
 * @param {'success'|'error'} type
 * @param {string} message
 */
function showStatus(type, message) {
  statusEl.className = type;
  statusEl.textContent = message;
  setTimeout(() => {
    statusEl.className = '';
    statusEl.textContent = '';
  }, 2000);
}

// ---------------------------------------------------------------------------
// Init — load current folder from storage
// ---------------------------------------------------------------------------

chrome.storage.sync.get({ downloadFolder: null }, (result) => {
  displayFolder(result.downloadFolder ?? null);
});

// ---------------------------------------------------------------------------
// Choose folder button — uses File System Access API
// ---------------------------------------------------------------------------

chooseBtn.addEventListener('click', async () => {
  try {
    // showDirectoryPicker is available in Chrome 86+
    const dirHandle = await /** @type {any} */ (window).showDirectoryPicker({ mode: 'readwrite' });
    const path = dirHandle.name;

    chrome.storage.sync.set({ downloadFolder: path }, () => {
      displayFolder(path);
      showStatus('success', 'Folder saved');
    });
  } catch (err) {
    // User cancelled the picker — not an error worth showing
    if (err instanceof Error && err.name === 'AbortError') return;
    showStatus('error', err instanceof Error ? err.message : 'Could not select folder');
  }
});

// ---------------------------------------------------------------------------
// Clear button — reset to browser default
// ---------------------------------------------------------------------------

clearBtn.addEventListener('click', () => {
  chrome.storage.sync.set({ downloadFolder: null }, () => {
    displayFolder(null);
    showStatus('success', 'Reset to browser default');
  });
});
