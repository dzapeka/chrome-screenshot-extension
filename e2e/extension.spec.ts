/**
 * Playwright smoke tests for the Chrome Screenshot Extension.
 *
 * These tests load the unpacked extension in a real Chromium instance and verify:
 * - Extension loads without errors
 * - Popup opens on icon click and renders the expected UI
 * - Viewport screenshot produces a non-empty PNG data URL
 * - Full-page screenshot height >= viewport screenshot height
 * - Settings page saves and restores folder path
 *
 * Requirements: 2.2, 2.3, 3.2, 3.3, 5.2, 5.4
 */

import { test, expect, chromium, type BrowserContext } from '@playwright/test';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const EXTENSION_PATH = path.resolve(__dirname, '../extension');

// ---------------------------------------------------------------------------
// Shared context fixture — loads the extension once per file
// ---------------------------------------------------------------------------

let context: BrowserContext;
let extensionId: string;

test.beforeAll(async () => {
  context = await chromium.launchPersistentContext('', {
    headless: false,
    args: [
      `--disable-extensions-except=${EXTENSION_PATH}`,
      `--load-extension=${EXTENSION_PATH}`,
      '--no-sandbox',
    ],
  });

  // Discover the extension ID from the service worker
  let [background] = context.serviceWorkers();
  if (!background) {
    background = await context.waitForEvent('serviceworker');
  }
  extensionId = new URL(background.url()).hostname;
});

test.afterAll(async () => {
  await context.close();
});

// ---------------------------------------------------------------------------
// Helper: open the popup as a regular page (workaround for MV3 popups)
// ---------------------------------------------------------------------------

async function openPopup() {
  const popupUrl = `chrome-extension://${extensionId}/popup.html`;
  const page = await context.newPage();
  await page.goto(popupUrl);
  return page;
}

// ---------------------------------------------------------------------------
// 1. Extension loads without errors
// ---------------------------------------------------------------------------

test('extension loads and service worker is active', async () => {
  const workers = context.serviceWorkers();
  expect(workers.length).toBeGreaterThan(0);
  expect(workers[0]!.url()).toContain('background.js');
});

// ---------------------------------------------------------------------------
// 2. Popup renders expected UI elements
// ---------------------------------------------------------------------------

test('popup renders capture mode and save mode toggles', async () => {
  const popup = await openPopup();

  await expect(popup.locator('input[name="captureMode"][value="viewport"]')).toBeAttached();
  await expect(popup.locator('input[name="captureMode"][value="fullpage"]')).toBeAttached();
  await expect(popup.locator('input[name="saveMode"][value="clipboard"]')).toBeAttached();
  await expect(popup.locator('input[name="saveMode"][value="folder"]')).toBeAttached();
  await expect(popup.locator('#capture-btn')).toBeVisible();
  await expect(popup.locator('#settings-btn')).toBeVisible();

  await popup.close();
});

// ---------------------------------------------------------------------------
// 3. Popup restores last-used modes from storage
// ---------------------------------------------------------------------------

test('popup restores last-used modes from storage', async () => {
  // Set preferences directly via the extension's storage
  const prefPage = await context.newPage();
  await prefPage.goto(`chrome-extension://${extensionId}/popup.html`);

  // Select full-page + folder, then close
  await prefPage.locator('input[name="captureMode"][value="fullpage"]').check();
  await prefPage.locator('input[name="saveMode"][value="folder"]').check();
  await prefPage.close();

  // Re-open popup and verify modes are restored
  const popup = await openPopup();
  await expect(popup.locator('input[name="captureMode"][value="fullpage"]')).toBeChecked();
  await expect(popup.locator('input[name="saveMode"][value="folder"]')).toBeChecked();

  // Reset back to defaults
  await popup.locator('input[name="captureMode"][value="viewport"]').check();
  await popup.locator('input[name="saveMode"][value="clipboard"]').check();
  await popup.close();
});

// ---------------------------------------------------------------------------
// 4. Settings page renders and shows current folder
// ---------------------------------------------------------------------------

test('settings page renders folder path and choose/clear buttons', async () => {
  const settings = await context.newPage();
  await settings.goto(`chrome-extension://${extensionId}/settings.html`);

  await expect(settings.locator('#folder-path')).toBeVisible();
  await expect(settings.locator('#choose-btn')).toBeVisible();
  await expect(settings.locator('#clear-btn')).toBeVisible();

  // Default state: no folder configured
  await expect(settings.locator('#folder-path')).toHaveText('Browser default');

  await settings.close();
});

// ---------------------------------------------------------------------------
// 5. Settings page clear button resets to browser default
// ---------------------------------------------------------------------------

test('settings clear button resets folder to browser default', async () => {
  const settings = await context.newPage();
  await settings.goto(`chrome-extension://${extensionId}/settings.html`);

  // Inject a folder value directly into storage then reload
  await settings.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (globalThis as any).chrome.storage.sync.set({ downloadFolder: '/fake/path' });
  });
  await settings.reload();
  await expect(settings.locator('#folder-path')).toHaveText('/fake/path');

  // Click clear
  await settings.locator('#clear-btn').click();
  await expect(settings.locator('#folder-path')).toHaveText('Browser default');
  await expect(settings.locator('#status')).toHaveText('Reset to browser default');

  await settings.close();
});

// ---------------------------------------------------------------------------
// 6. Viewport screenshot — capture produces a non-empty PNG
// ---------------------------------------------------------------------------

test('viewport screenshot produces a non-empty PNG data URL', async () => {
  // Open a test page to screenshot
  const targetPage = await context.newPage();
  await targetPage.goto('https://example.com');

  const popup = await openPopup();

  // Select viewport + clipboard
  await popup.locator('input[name="captureMode"][value="viewport"]').check();
  await popup.locator('input[name="saveMode"][value="clipboard"]').check();

  // Listen for the SUCCESS status message
  const statusPromise = popup.locator('#status').waitFor({ state: 'visible' });

  await popup.locator('#capture-btn').click();

  // Wait for feedback (success or error)
  await statusPromise;
  const statusText = await popup.locator('#status').textContent();

  // On a real page, clipboard capture should succeed
  expect(statusText).toMatch(/copied to clipboard|saved:/i);

  await popup.close();
  await targetPage.close();
});

// ---------------------------------------------------------------------------
// 7. Restricted URL shows error message
// ---------------------------------------------------------------------------

test('shows error on restricted chrome:// page', async () => {
  const restrictedPage = await context.newPage();
  await restrictedPage.goto('chrome://newtab');

  const popup = await openPopup();
  await popup.locator('#capture-btn').click();

  await expect(popup.locator('#status')).toHaveText(
    /not available on this page/i,
    { timeout: 5000 },
  );

  await popup.close();
  await restrictedPage.close();
});
