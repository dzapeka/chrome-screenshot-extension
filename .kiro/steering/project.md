# Project Overview

This is a Manifest V3 Google Chrome extension for capturing screenshots (viewport or full-page) and saving them to the clipboard or a folder on disk.

## Tech Stack

- **Extension**: Vanilla JS (MV3 service worker, content script, popup, settings, offscreen document)
- **Pure logic / utilities**: TypeScript (`src/`)
- **Unit & property tests**: Vitest + fast-check (`src/*.test.ts`)
- **E2E smoke tests**: Playwright (`e2e/`)
- **Package manager**: npm

## Project Structure

```
extension/          # Chrome extension files (JS, HTML) — loaded directly by Chrome
  manifest.json     # MV3 manifest
  background.js     # Service worker — orchestrates capture and save
  content.js        # Injected on demand for full-page scroll capture
  popup.html/js     # Extension popup UI
  settings.html/js  # Settings page (folder picker)
  offscreen.html/js # Offscreen document for clipboard writes (MV3 requirement)
  icons/            # PNG icons: icon16.png, icon48.png, icon128.png

scripts/
  generate-icons.mjs  # Generates PNG icons (no dependencies, pure Node.js)

src/                # Pure TypeScript logic — testable without browser APIs
  utils.ts          # generateFilename, computeScrollOffsets, isRestrictedUrl
  storage.ts        # readPreferences, writePreferences (chrome.storage.sync wrappers)
  stitching.ts      # computeStitchPlan — pure fixed-element deduplication logic
  *.test.ts         # Vitest unit + fast-check property tests

e2e/                # Playwright end-to-end smoke tests (require real Chromium)
  extension.spec.ts

tsconfig.json       # Covers src/ only
tsconfig.e2e.json   # Covers e2e/ and playwright.config.ts
vitest.config.ts    # Excludes e2e/ from Vitest
playwright.config.ts
```

## Key Design Decisions

- `extension/` files are plain JS — they run directly in Chrome without a build step
- `src/` is TypeScript — pure logic that can be unit tested in Node via Vitest
- Inlined helpers in `background.js` and `content.js` (copies of `src/utils.ts` logic) because MV3 service workers and injected content scripts cannot import from `src/` at runtime
- **Full-page capture uses `chrome.debugger`** — `Page.captureScreenshot` with `captureBeyondViewport: true` is more reliable than scroll-and-stitch; requires `debugger` permission and shows a brief browser banner
- **Clipboard writes are handled in the popup** — `navigator.clipboard.write` requires a focused document; the popup window is focused while open, so background sends the PNG data URL back to the popup via `runtime.sendMessage({ status: 'WRITE_CLIPBOARD', dataUrl })` and the popup performs the write
- **Offscreen document is used only for blob URL creation** — `URL.createObjectURL` is unavailable in service workers; the offscreen doc converts data URLs to blob URLs for `chrome.downloads`
- `chrome.downloads` used for folder saves; `showDirectoryPicker()` used only to record the folder path in settings

## Running Tests

```bash
# Unit + property + integration tests (fast, no browser needed)
npm test

# TypeScript type checking
npm run typecheck

# E2E smoke tests (requires Chromium, opens a real browser window)
npm run test:e2e
```

## Icons

Icons are located in `extension/icons/` (16×16, 48×48, 128×128 PNG).
Design: blue background (`#2563eb`) with a white camera shape — matches the popup button color.
To regenerate: `node scripts/generate-icons.mjs`

## Git

- Main branch: `main`
- Commit messages in English
