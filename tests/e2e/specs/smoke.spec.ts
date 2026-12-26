import { expect, test } from '@playwright/test';

test('events created during a disconnect replay on reconnect', async ({ page, browser }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Start demo incident' }).click();
  await expect(page.getByRole('status')).toHaveText('Live');
  const invite = await page.locator('code').innerText();

  const context = await browser.newContext();
  const crew = await context.newPage();
  await crew.goto(invite);
  await crew.getByPlaceholder('Display name').fill('Crew 1');
  await crew.getByPlaceholder('Role or organization').fill('Fire');
  await crew.getByRole('button', { name: 'Join incident' }).click();
  await expect(crew.getByRole('status')).toHaveText('Live');

  await crew.getByRole('button', { name: 'Demo Controls' }).click();
  await crew.getByRole('button', { name: 'Simulate disconnect (5s)' }).click();
  await expect(crew.getByRole('status')).toHaveText(/^Reconnecting \(attempt \d+\)\.\.\.$/);

  await page.getByRole('button', { name: 'Demo Controls' }).click();
  await page.getByRole('button', { name: 'Spawn single hazard' }).click();
  await expect(page.getByText('PIN_CREATED')).toBeVisible();
  await expect(crew.getByText('PIN_CREATED')).toHaveCount(0);

  await expect(crew.getByRole('status')).toHaveText('Syncing missed events...', {
    timeout: 10_000,
  });
  await expect(crew.getByRole('status')).toHaveText(/^Synced \(\+\d+ events?\)$/);
  await expect(crew.getByRole('status')).toHaveText('Live');
  await expect(crew.getByText('PIN_CREATED')).toBeVisible();

  await page.getByRole('button', { name: 'End incident' }).click();
  await expect(page.getByText('Incident closed.')).toBeVisible();
  await expect(crew.getByRole('status')).toHaveText('Offline');
  await context.close();
});
