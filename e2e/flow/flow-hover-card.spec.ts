import { test, expect, type Page } from '@playwright/test';
import { chooseRigInDrawer, watchErrors } from '@root/e2e/support/fleet';

// C70: Handoff Flow's hover card never comes back over the agent panel after a click. A click on a
// one-seat box opens the agent panel; the hand never holds still, and the card used to return on the
// next pointer move and stay while the pointer rested on the box.

const FROZEN = '/?frozen=busy-2026-10-18&v=2';

async function openFlow(page: Page) {
  await page.goto(FROZEN);

  const gotIt = page.getByRole('button', { name: /got it/i });

  if (await gotIt.count()) {
    await gotIt.first().click();
  }

  await page.getByTestId('ar-group-work').click();
  await page.getByTestId('ar-page-flow').click();
  await chooseRigInDrawer(page, 'm2:appyrig-v15-loadout');
  await expect(page.getByTestId('flow-stage').first()).toBeVisible();
}

test.describe('Handoff Flow hover card after a click (C70)', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  for (const stage of ['build', 'qa']) {
    test(`clicking the ${stage} box: the card stays gone while the pointer rests on it`, async ({
      page,
    }) => {
      const errors = watchErrors(page);

      await openFlow(page);

      const box = (await page
        .locator(`[data-testid="flow-stage"][data-stage="${stage}"]`)
        .boundingBox())!;
      const x = box.x + box.width / 2;
      const y = box.y + box.height / 2;
      const card = page.getByTestId('flow-hover-card');

      await page.mouse.move(x - 6, y);
      await page.mouse.move(x, y);
      await expect(card).toHaveCount(1);

      await page.mouse.down();
      await page.mouse.up();
      await expect(page.getByTestId('agent-panel')).toBeVisible();
      await page.mouse.move(x + 2, y + 1);
      await page.mouse.move(x + 3, y - 1);
      // two frames: React has drawn whatever those moves asked for
      await page.evaluate(
        () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
      );
      await expect(card).toHaveCount(0);

      // leaving and coming back shows it again
      await page.mouse.move(x, box.y - 60);
      await page.mouse.move(x, y);
      await expect(card).toHaveCount(1);
      expect(errors).toEqual([]);
    });
  }
});
