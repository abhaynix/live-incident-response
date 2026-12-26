import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './specs',
  use: { baseURL: process.env['E2E_BASE_URL'] ?? 'http://localhost:8080' },
  projects: [{ name: 'mobile', use: { ...devices['Pixel 7'] } }],
});
