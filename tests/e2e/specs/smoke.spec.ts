import { expect, test } from '@playwright/test';

test('web loads and reaches the API', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('status')).toHaveText('API: ok');
});
