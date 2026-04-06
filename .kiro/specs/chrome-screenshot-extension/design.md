# Design Document: Chrome Screenshot Extension

## Overview

A Manifest V3 Google Chrome extension that lets users capture screenshots of web pages (viewport or full page) and save them either to the clipboard or to a folder on disk. Activation is via a keyboard shortcut (`Ctrl+Shift+S` / `Cmd+Shift+S`) or by clicking the toolbar icon. User preferences (capture mode, save mode, download folder) are persisted in `chrome.storage.sync`.

The extension is composed of four main pieces:

- **Background Service Worker** — orchestrates capture and save operations, handles shortcut commands
- **Popup UI** — mode selection, progress feedback, confirmation/error messages, clipboard writes
- **Content Script** — present but unused for capture; full-page capture is handled via `chrome.debugger`
- **Settings Page** — folder configuration

---

## Architecture

```mermaid
flowchart TD
    User -->|Ctrl+Shift+S or icon click| Popup
    User -->|context menu / popup button| SettingsPage

    Popup -->|CAPTURE_VIEWPORT message| BSW[Background Service Worker]
    Popup -->|CAPTURE_FULLPAGE message| BSW
    BSW -->|chrome.tabs.captureVisibleTab| ChromeAPI
    BSW -->|chrome.debugger attach + Page.captureScreenshot| ChromeAPI
    BSW -->|chrome.downloads.download| ChromeAPI
    BSW -->|WRITE_CLIPBOARD + dataUrl| Popup
    Popup -->|navigator.clipboard.write| ClipboardAPI
    BSW -->|statusUpdate| Popup

    SettingsPage -->|read/write folderPath| StorageSync[chrome.storage.sync]
    BSW -->|read preferences| StorageSync
    Popup -->|read/write lastMode| StorageSync

    BSW -->|CREATE_BLOB_URL| OffscreenDoc[Offscreen Document]
    OffscreenDoc -->|blob URL| BSW
```

### Key Design Decisions

- **Manifest V3** — required for new Chrome extensions; service workers replace background pages.
- **`chrome.debugger` for full-page capture** — `Page.captureScreenshot` with `captureBeyondViewport: true` captures the entire page in a single call; more reliable than scroll-and-stitch. Requires a 300ms delay after `Emulation.setDeviceMetricsOverride` to allow re-render before capture.
- **Clipboard writes delegated to popup** — `navigator.clipboard.write` requires a focused document; service workers and offscreen documents are never focused. Background sends `{ status: 'WRITE_CLIPBOARD', dataUrl }` to the popup, which performs the write while it still has focus.
- **Offscreen document for blob URL creation only** — `URL.createObjectURL` is unavailable in service workers; the offscreen doc converts data URLs to blob URLs for `chrome.downloads`.
- **`chrome.downloads` for folder save** — the Downloads API provides the `saveAs` dialog and respects a configured download path; direct folder picker (`showDirectoryPicker`) is used on the settings page to record the preferred path, but actual saving goes through `chrome.downloads`.

---

## Components and Interfaces

### Background Service Worker (`background.js`)

Listens for:
- `chrome.commands.onCommand` — shortcut activation → opens popup
- `chrome.action.onClicked` — icon click → opens popup
- `chrome.runtime.onMessage` — messages from popup and content script

Message API (popup → background):

```ts
// Request
type CaptureRequest =
  | { type: 'CAPTURE_VIEWPORT'; saveMode: SaveMode }
  | { type: 'CAPTURE_FULLPAGE'; saveMode: SaveMode }
  | { type: 'CANCEL_CAPTURE' }

// Response (sent back via sendResponse or runtime.sendMessage)
type CaptureResponse =
  | { status: 'PROGRESS'; percent: number }
  | { status: 'SUCCESS'; filename?: string }
  | { status: 'WRITE_CLIPBOARD'; dataUrl: string }  // background delegates clipboard write to popup
  | { status: 'ERROR'; reason: string }
  | { status: 'TIMEOUT' }
```

Message API (content script → background):

```ts
type ChunkMessage = {
  type: 'CHUNK';
  dataUrl: string;   // PNG data URL of the captured section
  index: number;
  total: number;
  scrollY: number;
  viewportHeight: number;
  pageHeight: number;
}
```

### Popup (`popup.html` / `popup.js`)

- Renders capture mode toggle (Viewport / Full Page)
- Renders save mode toggle (Clipboard / Folder)
- Reads last-used modes from `chrome.storage.sync` on open
- Sends `CaptureRequest` to background on "Capture" button click
- Displays loading spinner while capture is in progress
- Handles `WRITE_CLIPBOARD` message from background: fetches the data URL, creates a `ClipboardItem`, and calls `navigator.clipboard.write` (popup has document focus)
- Displays success or error feedback for 2 seconds then resets
- Contains a "Settings" button that opens `settings.html`

### Content Script (`content.js`)

Present in the extension but not used for capture. Full-page capture is handled entirely via `chrome.debugger` in the background service worker.

### Offscreen Document (`offscreen.html` / `offscreen.js`)

Used exclusively for blob URL creation (required for `chrome.downloads`):
- Receives a `CREATE_BLOB_URL` message with a PNG data URL
- Converts to `Blob` via `fetch`, returns a blob URL via `URL.createObjectURL`
- Responds with `{ success: true, blobUrl }` or `{ success: false, reason }`

---

## Data Models

### `chrome.storage.sync` Schema

```ts
interface SyncStorage {
  captureMode: 'viewport' | 'fullpage';   // last used, default: 'viewport'
  saveMode: 'clipboard' | 'folder';       // last used, default: 'clipboard'
  downloadFolder: string | null;          // null = use browser default
}
```

### Internal Capture State (in-memory, Background Service Worker)

```ts
// Full-page capture uses chrome.debugger — no chunked session state needed.
// Viewport capture is a single chrome.tabs.captureVisibleTab call.
```

### Screenshot Metadata

```ts
interface ScreenshotResult {
  dataUrl: string;          // final PNG data URL
  filename: string;         // e.g. "screenshot-2024-01-15-14-30-00.png"
  width: number;
  height: number;
}
```

---

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system — essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

> **Property Reflection:** The prework identified five candidate properties. After reflection:
> - Requirements 3.3 and 3.4 both concern full-page scroll coverage — merged into Property 2.
> - Requirements 5.6 covers both the raw storage round-trip and the popup restore flow — a single property captures both since the popup restore is just a read after a write.
> - Requirements 3.5 (fixed-element deduplication) and 4.3 (filename format) are independent and kept separate.
> - Final set: 4 distinct properties.

### Property 1: Preferences storage round-trip

*For any* valid combination of `captureMode` (`'viewport'` | `'fullpage'`) and `saveMode` (`'clipboard'` | `'folder'`), writing those values to `chrome.storage.sync` and then reading them back — including on the next popup open — should return the exact same values that were written.

**Validates: Requirements 5.6**

### Property 2: Full-page scroll positions cover the entire page

*For any* page height and viewport height (where viewport height > 0 and page height ≥ viewport height), the list of scroll offsets computed by the full-page capture algorithm should cover every pixel row of the page exactly once — no row is skipped and no row is covered by more than one chunk.

**Validates: Requirements 3.3, 3.4**

### Property 3: Filename format invariant

*For any* `Date` object representing the moment a screenshot is saved, the generated filename should match the pattern `screenshot-YYYY-MM-DD-HH-mm-ss.png` exactly, with zero-padded month, day, hour, minute, and second fields.

**Validates: Requirements 4.3**

### Property 4: Fixed-element deduplication in stitched image

*For any* page layout containing one or more fixed-position elements at arbitrary positions, and for any number of scroll sections required to capture the full page, the stitching algorithm should produce a final image in which each fixed element's pixel region appears exactly once — neither omitted nor duplicated.

**Validates: Requirements 3.5**

---

## Error Handling

| Scenario | Detection | Response |
|---|---|---|
| Active tab is `chrome://` or `chrome-extension://` | Check `tab.url` before capture | Show "Screenshots are not available on this page" in popup |
| Tab permission denied | `chrome.tabs.captureVisibleTab` throws | Show "Permission required" message with link to grant |
| Capture timeout (> 30 s) | `setTimeout` in background | Cancel session, send `TIMEOUT` status to popup |
| Clipboard write failure | Popup catches `navigator.clipboard.write` rejection | Show error message with reason |
| Download failure | `chrome.downloads.download` callback `error` field | Show error message with reason |
| No folder configured | Check `downloadFolder` in storage | Fall back to browser default downloads folder silently |

---

## Testing Strategy

### Unit Tests

Focus on pure logic that can be tested in isolation (Jest or Vitest):

- Filename generation: given a `Date`, produces the correct `screenshot-YYYY-MM-DD-HH-mm-ss.png` string
- Scroll position calculation: given page height and viewport height, produces the correct list of scroll offsets
- Fixed-element deduplication logic: given a list of chunks and fixed-element rects, produces a correctly stitched canvas
- Storage read/write helpers: mock `chrome.storage.sync` and verify round-trip behavior
- URL validation: `chrome://` and `chrome-extension://` URLs are correctly identified as restricted

### Property-Based Tests

Using **fast-check** (TypeScript/JavaScript PBT library), minimum 100 iterations per property:

- **Property 1 — Preferences storage round-trip**: generate arbitrary `captureMode`/`saveMode` pairs, write to mocked `chrome.storage.sync`, read back, assert equality. Also simulate popup open/close cycles and verify restored values match last written values.
  Tag: `Feature: chrome-screenshot-extension, Property 1: preferences storage round-trip`

- **Property 2 — Full-page scroll positions cover the entire page**: generate arbitrary `pageHeight` (integer ≥ 1) and `viewportHeight` (integer ≥ 1, ≤ pageHeight) values, compute scroll offsets, assert every pixel row 0..pageHeight-1 is covered by exactly one chunk.
  Tag: `Feature: chrome-screenshot-extension, Property 2: full-page scroll positions cover the entire page`

- **Property 3 — Filename format invariant**: generate arbitrary `Date` objects (valid timestamps), call the filename generator, assert result matches `/^screenshot-\d{4}-\d{2}-\d{2}-\d{2}-\d{2}-\d{2}\.png$/`.
  Tag: `Feature: chrome-screenshot-extension, Property 3: filename format invariant`

- **Property 4 — Fixed-element deduplication in stitched image**: generate arbitrary page layouts with fixed elements at random positions and arbitrary scroll section counts, run the stitching algorithm, assert each fixed element's pixel region appears exactly once in the output.
  Tag: `Feature: chrome-screenshot-extension, Property 4: fixed-element deduplication in stitched image`

### Integration / Smoke Tests

- Load the unpacked extension in a headless Chrome instance (Puppeteer) and verify:
  - Popup opens on icon click
  - Viewport screenshot produces a non-empty PNG
  - Full-page screenshot height ≥ viewport screenshot height
  - Settings page saves and restores folder path
- Smoke test: extension loads without errors on a standard `https://` page
