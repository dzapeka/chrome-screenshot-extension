import { defineConfig } from '@playwright/test';
import path from 'path';

export default defineConfig({
  testDir: './e2e',
  timeout: 30_000,
  use: {
    // Extensions require a persistent context — configured per test
    headless: false, // Chrome extensions don't work in headless mode
  },
  projects: [
    {
      name: 'chromium-extension',
      use: {
        channel: 'chromium',
      },
    },
  ],
});
