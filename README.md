# Screenshot Extension

A Manifest V3 Chrome extension for capturing screenshots of web pages and saving them to the clipboard or a folder on disk.

## Features

- **Viewport screenshot** — captures only the visible area of the page
- **Full-page screenshot** — captures the entire page via `chrome.debugger` (`Page.captureScreenshot` with `captureBeyondViewport: true`)
- **Save to clipboard** — copies the PNG directly to the system clipboard (write happens in the popup window which has document focus)
- **Save to folder** — saves a timestamped PNG file (`screenshot-YYYY-MM-DD-HH-mm-ss.png`)
- **Keyboard shortcut** — `Ctrl+Shift+S` / `Cmd+Shift+S`
- **Persistent preferences** — last used capture mode and save mode are remembered

## Installation (unpacked)

1. Clone the repo
2. Open `chrome://extensions` in Chrome
3. Enable **Developer mode** (top right)
4. Click **Load unpacked** and select the `extension/` folder

## Usage

Click the extension icon in the toolbar (or press `Ctrl+Shift+S`) to open the popup:

1. Choose **Viewport** or **Full Page**
2. Choose **Clipboard** or **Folder**
3. Click **Capture**

To configure the save folder, click **⚙ Settings** in the popup.

## Project Structure

```
extension/       # Chrome extension (plain JS, loaded directly by Chrome)
src/             # Pure TypeScript utilities (testable in Node)
e2e/             # Playwright end-to-end smoke tests
scripts/         # Helper scripts (icon generator)
```

## Development

```bash
# Install dependencies
npm install

# Run unit + property + integration tests
npm test

# TypeScript type checking
npm run typecheck

# E2E smoke tests (opens a real browser window)
npm run test:e2e

# Regenerate icons
node scripts/generate-icons.mjs
```

## Notes

- Full-page capture uses `chrome.debugger` which briefly shows a "DevTools is debugging this browser" banner — this is a Chrome security requirement and cannot be suppressed

## Tech Stack

- **Extension**: Vanilla JS (MV3)
- **Utilities**: TypeScript
- **Unit/property tests**: Vitest + fast-check
- **E2E tests**: Playwright
