# Implementation Plan: Chrome Screenshot Extension

## Overview

Implement a Manifest V3 Chrome extension with viewport and full-page screenshot capture, clipboard and folder save modes, a popup UI, settings page, and background service worker orchestration.

## Tasks

- [x] 1. Set up project structure and manifest
  - Create the extension directory layout: `manifest.json`, `background.js`, `popup.html`, `popup.js`, `content.js`, `settings.html`, `settings.js`, `offscreen.html`, `offscreen.js`
  - Write `manifest.json` (MV3) declaring the service worker, action, commands (`Ctrl+Shift+S` / `Cmd+Shift+S`), permissions (`activeTab`, `scripting`, `downloads`, `clipboardWrite`, `storage`, `offscreen`), and host permissions
  - Set up `package.json` with Vitest and fast-check as dev dependencies for unit and property tests
  - _Requirements: 1.1, 2.1_

- [x] 2. Implement core utility functions
  - [x] 2.1 Implement filename generator
    - Write `generateFilename(date: Date): string` that returns `screenshot-YYYY-MM-DD-HH-mm-ss.png` with zero-padded fields
    - _Requirements: 4.3_

  - [x] 2.2 Write property test for filename generator (Property 3)
    - **Property 3: Filename format invariant**
    - Generate arbitrary `Date` objects, assert result matches `/^screenshot-\d{4}-\d{2}-\d{2}-\d{2}-\d{2}-\d{2}\.png$/`
    - **Validates: Requirements 4.3**
    - Tag: `Feature: chrome-screenshot-extension, Property 3: filename format invariant`

  - [x] 2.3 Implement scroll offset calculator
    - Write `computeScrollOffsets(pageHeight: number, viewportHeight: number): number[]` returning the list of scroll positions that cover every pixel row exactly once
    - _Requirements: 3.3, 3.4_

  - [x] 2.4 Write property test for scroll offset calculator (Property 2)
    - **Property 2: Full-page scroll positions cover the entire page**
    - Generate arbitrary integer `pageHeight` (≥ 1) and `viewportHeight` (1 ≤ viewportHeight ≤ pageHeight), assert every pixel row 0..pageHeight-1 is covered by exactly one chunk
    - **Validates: Requirements 3.3, 3.4**
    - Tag: `Feature: chrome-screenshot-extension, Property 2: full-page scroll positions cover the entire page`

  - [x] 2.5 Implement URL restriction check
    - Write `isRestrictedUrl(url: string): boolean` returning `true` for `chrome://` and `chrome-extension://` URLs
    - _Requirements: 6.1_

- [x] 3. Implement storage helpers
  - [x] 3.1 Write `readPreferences` and `writePreferences` helpers
    - Wrap `chrome.storage.sync` get/set for `captureMode`, `saveMode`, and `downloadFolder` with typed defaults
    - _Requirements: 5.4, 5.5, 5.6_

  - [x] 3.2 Write property test for preferences storage round-trip (Property 1)
    - **Property 1: Preferences storage round-trip**
    - Generate arbitrary `captureMode` / `saveMode` pairs, write via `writePreferences`, read back via `readPreferences` (mocked `chrome.storage.sync`), assert equality; simulate popup open/close cycles
    - **Validates: Requirements 5.6**
    - Tag: `Feature: chrome-screenshot-extension, Property 1: preferences storage round-trip`

- [x] 4. Checkpoint — Ensure all utility and storage tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [x] 5. Implement the offscreen document for clipboard writes
  - Write `offscreen.html` and `offscreen.js`
  - `offscreen.js` listens for a message containing a PNG data URL, converts it to a `Blob`, and writes it to the clipboard via `navigator.clipboard.write`
  - Responds with `{ success: true }` or `{ success: false, reason: string }`
  - _Requirements: 4.2_

- [x] 6. Implement the content script
  - [x] 6.1 Write `content.js` scroll-and-chunk logic
    - Measure `document.body.scrollHeight` and `window.innerHeight`
    - Compute scroll offsets using the utility from task 2.3
    - For each offset: scroll, send `CHUNK_READY` message to background, wait for `NEXT` acknowledgement
    - After all chunks, send `STITCH` message with fixed-element bounding rects
    - _Requirements: 3.3, 3.4, 3.5_

  - [x] 6.2 Implement fixed-element detection and stitching exclusion metadata
    - Query all `position: fixed` elements, record their `getBoundingClientRect()` data
    - Include this metadata in the `STITCH` message so the background can mask duplicated regions
    - _Requirements: 3.5_

- [x] 7. Implement the background service worker
  - [x] 7.1 Set up message router and command listener
    - Register `chrome.commands.onCommand` and `chrome.action.onClicked` to open the popup
    - Register `chrome.runtime.onMessage` handler routing `CAPTURE_VIEWPORT`, `CAPTURE_FULLPAGE`, `CANCEL_CAPTURE`, and `CHUNK` message types
    - _Requirements: 1.1, 1.2, 2.1, 2.2_

  - [x] 7.2 Implement viewport capture flow
    - On `CAPTURE_VIEWPORT`: validate tab URL (use utility from 2.5), call `chrome.tabs.captureVisibleTab`, produce a `ScreenshotResult`, then dispatch to save handler
    - Send `PROGRESS` and `SUCCESS`/`ERROR` status messages back to popup
    - _Requirements: 3.2, 6.1, 6.2_

  - [x] 7.3 Implement full-page capture flow
    - On `CAPTURE_FULLPAGE`: inject content script via `chrome.scripting.executeScript`, manage `CaptureSession` state, collect `CHUNK` messages, call `captureVisibleTab` per chunk, enforce 30 s timeout
    - _Requirements: 3.3, 3.4, 6.3, 6.4_

  - [x] 7.4 Implement image stitching with fixed-element deduplication
    - Use an `OffscreenCanvas` to composite chunk data URLs in scroll order
    - For each fixed-element rect, paint it only from the first chunk and mask it in subsequent chunks
    - Produce the final `ScreenshotResult`
    - _Requirements: 3.5_

  - [x] 7.5 Write property test for fixed-element deduplication (Property 4)
    - **Property 4: Fixed-element deduplication in stitched image**
    - Generate arbitrary page layouts with fixed elements at random positions and arbitrary scroll section counts, run the stitching algorithm, assert each fixed element's pixel region appears exactly once
    - **Validates: Requirements 3.5**
    - Tag: `Feature: chrome-screenshot-extension, Property 4: fixed-element deduplication in stitched image`

  - [x] 7.6 Implement save dispatcher
    - For `saveMode === 'clipboard'`: create/reuse offscreen document, send PNG data URL, handle response
    - For `saveMode === 'folder'`: read `downloadFolder` from storage, call `chrome.downloads.download` with the generated filename; fall back to browser default if no folder configured
    - _Requirements: 4.2, 4.3, 4.4, 4.5, 4.6, 5.5_

- [x] 8. Checkpoint — Ensure all background service worker tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [x] 9. Implement the popup UI
  - [x] 9.1 Write `popup.html` and `popup.js`
    - Render capture mode toggle (Viewport / Full Page) and save mode toggle (Clipboard / Folder)
    - On open: call `readPreferences` and restore last-used modes
    - On "Capture" click: call `writePreferences` to persist current modes, send `CaptureRequest` to background
    - _Requirements: 2.2, 3.1, 4.1, 5.6_

  - [x] 9.2 Implement popup feedback states
    - Show loading spinner while capture is in progress (on `PROGRESS` status)
    - Show success message (with filename if folder save) for 2 seconds then reset
    - Show error message with reason on `ERROR` or `TIMEOUT` status
    - _Requirements: 4.4, 4.5, 4.6, 6.3, 6.4_

  - [x] 9.3 Add "Settings" button
    - Opens `settings.html` via `chrome.runtime.openOptionsPage` or `chrome.tabs.create`
    - _Requirements: 5.1_

- [x] 10. Implement the settings page
  - Write `settings.html` and `settings.js`
  - On load: read and display current `downloadFolder` from `chrome.storage.sync`
  - "Choose Folder" button: call `showDirectoryPicker()`, save the resulting path string to `chrome.storage.sync`
  - _Requirements: 5.1, 5.2, 5.3, 5.4_

- [x] 11. Integration wiring and end-to-end smoke tests
  - [x] 11.1 Wire all components together and verify message flows
    - Confirm popup → background → content script → background → save path works for both capture modes and both save modes
    - _Requirements: 3.2, 3.3, 4.2, 4.3_

  - [x] 11.2 Write Puppeteer smoke tests
    - Load unpacked extension in headless Chrome
    - Verify popup opens on icon click, viewport screenshot produces a non-empty PNG, full-page screenshot height ≥ viewport height, settings page saves and restores folder path
    - _Requirements: 2.2, 2.3, 3.2, 3.3, 5.2, 5.4_

- [x] 12. Final checkpoint — Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

## Notes

- Tasks marked with `*` are optional and can be skipped for a faster MVP
- Each task references specific requirements for traceability
- Property tests use **fast-check** with a minimum of 100 iterations per property
- Unit tests use **Vitest**
- Checkpoints ensure incremental validation at logical boundaries
