import { expect, test } from '@playwright/test';

test('delivers live events across two isolated clients in under 500ms', async ({
  browser,
  request,
}) => {
  const readyRes = await request.get('/api/readyz');
  expect(readyRes.status()).toBe(200);
  const readyBody = (await readyRes.json()) as {
    status: string;
    checks: { postgres: string; redis: string };
  };
  expect(readyBody).toEqual({
    status: 'ready',
    checks: { postgres: 'ok', redis: 'ok' },
  });

  const ownerContext = await browser.newContext();
  const fieldContext = await browser.newContext();
  try {
    const owner = await ownerContext.newPage();
    const field = await fieldContext.newPage();

    await owner.goto('/');
    await owner.getByRole('button', { name: 'Start demo incident' }).click();
    await expect(owner.getByRole('status')).toHaveText('Live');
    const invite = await owner.locator('code').innerText();

    await field.goto(invite);
    await field.getByPlaceholder('Display name').fill('Field Responder');
    await field.getByPlaceholder('Role or organization').fill('Hazmat');
    await field.getByRole('button', { name: 'Join incident' }).click();
    await expect(field.getByRole('status')).toHaveText('Live');

    await expect(owner.getByTestId('live-telemetry')).toContainText('2 active');
    await expect(field.getByTestId('live-telemetry')).toContainText('2 active');

    await owner.getByRole('button', { name: 'Demo Controls' }).click();
    const spawnButton = owner.getByRole('button', { name: 'Spawn single hazard' });
    await expect(spawnButton).toBeVisible();

    const start = performance.now();
    await spawnButton.click();
    await expect(field.getByText('PIN_CREATED')).toBeVisible();
    const latencyMs = performance.now() - start;

    expect(latencyMs).toBeLessThan(500);

    const ownerSeq = await owner.getByTestId('header-last-seen-seq').innerText();
    await expect(field.getByTestId('header-last-seen-seq')).toHaveText(ownerSeq);
  } finally {
    await ownerContext.close();
    await fieldContext.close();
  }
});
