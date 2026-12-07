import { test, expect, type Page } from '@playwright/test';
import { quietIntro, watchErrors } from '@root/e2e/support/fleet';

/**
 * Wall layout in a real browser (jsdom has no CSS): a long seat name never runs under the card's ⋯
 * (C69), and focusing a rig from the Rigs drawer never changes the header's height (C74).
 * Frozen busy snapshot; C69 renames one seat to the long name David saw.
 */
const FROZEN = '/?frozen=busy-2026-10-18&v=2';
const LONG = 'community-builder-lab-plan';
const SEAT = 'dev-build@appyrig-v15-loadout';
const RIG = 'm2:appyrig-v15-loadout';

async function openWall(page: Page) {
  await page.goto(FROZEN);
  await quietIntro(page);
  await page.getByTestId('ar-page-wall').click();
  await page.evaluate(() => document.fonts.ready.then(() => true));
}

/** The header's height once it holds still (the drawer and the focus scroll settle first). */
async function headHeight(page: Page): Promise<number> {
  let last = -1;
  let now = -2;

  await expect
    .poll(
      async () => {
        last = now;
        now = Math.round((await page.getByTestId('ar-page-head').boundingBox())!.height);

        return now === last;
      },
      { intervals: [300], timeout: 10_000 }
    )
    .toBe(true);

  return now;
}

test.describe('Wall card: a long name stops before the ⋯ (C69)', () => {
  for (const width of [1280, 1440]) {
    test(`at ${width}`, async ({ page }) => {
      const errors = watchErrors(page);

      await page.setViewportSize({ width, height: 900 });
      await page.route('**/busy-2026-10-18.json*', async (route) => {
        const res = await route.fetch();
        const body = (await res.text()).replaceAll(SEAT, `${LONG}@appyrig-v15-loadout`);

        await route.fulfill({ response: res, body });
      });
      await openWall(page);

      const card = page.locator(`[data-seat-id="${LONG}@appyrig-v15-loadout"]`).first();

      await card.scrollIntoViewIfNeeded();
      await expect(card.locator('.wcard-name')).toHaveText(LONG);

      const m = await card.evaluate((el) => {
        const box = (s: string) => {
          const e = el.querySelector(s) as HTMLElement | null;

          return e
            ? { ...e.getBoundingClientRect().toJSON(), sw: e.scrollWidth, cw: e.clientWidth }
            : null;
        };

        return {
          face: box('.wcard-face')!,
          head: box('.wcard-head')!,
          name: box('.wcard-name')!,
          mark: box('.wcard-head .harness-mark'),
          chip: box('.wcard-head .chip'),
          more: box('.ar-wall-more')!,
        };
      });

      expect([Math.round(m.face.width), Math.round(m.face.height)], 'fixed card size').toEqual([
        232, 134,
      ]);
      expect(m.head.sw, 'the head never overflows').toBeLessThanOrEqual(m.head.cw);
      expect(m.name.sw, 'the long name is cut with an ellipsis').toBeGreaterThan(m.name.cw);
      for (const [part, b] of Object.entries({ name: m.name, mark: m.mark, chip: m.chip })) {
        if (b) {
          expect(b.right, `${part} ends left of the ⋯`).toBeLessThanOrEqual(m.more.left);
        }
      }

      // the chip gave way first, down to its readable floor (36 px), and only then the name was cut
      expect(m.chip?.width ?? 0, 'the model chip stops at its floor').toBeGreaterThanOrEqual(35.5);
      expect(errors).toEqual([]);
    });
  }
});

/** Each card head on screen: the model chip's right edge against the head's content edge, and the name. */
async function heads(page: Page) {
  return page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('.wcard-head')].map((head) => {
      const cs = getComputedStyle(head);
      const edge = head.getBoundingClientRect().right - parseFloat(cs.paddingRight);
      const name = head.querySelector<HTMLElement>('.wcard-name')!;
      const chip = head.querySelector<HTMLElement>('.chip');

      return {
        name: name.textContent ?? '',
        cut: name.scrollWidth > name.clientWidth,
        gap: chip ? Math.abs(chip.getBoundingClientRect().right - edge) : 0,
      };
    })
  );
}

test.describe('Card heads: the name grows, so the mark and model chip sit right (C69 follow-up)', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('Wall: every chip ends at the head edge, and mid-length names show whole', async ({
    page,
  }) => {
    await openWall(page);
    await expect(page.locator('.wcard-head').first()).toBeVisible();

    const all = await heads(page);

    expect(all.length).toBeGreaterThan(10);
    expect(
      all.filter((h) => h.gap > 0.5).map((h) => h.name),
      'chips not at the edge'
    ).toEqual([]);
    expect(all.find((h) => h.name === 'dev-build')?.cut, 'a short name is whole').toBe(false);
    // the name wins: the chip gives way first, so names of this length stay whole
    for (const name of ['yt-scripting-dev', 'operator-human', 'd09-runlog-rsch']) {
      expect(all.find((h) => h.name === name)?.cut, `${name} shows whole`).toBe(false);
    }
  });

  test('Rig Map: the chip ends at the head edge', async ({ page }) => {
    await page.goto(FROZEN);
    await quietIntro(page);
    await page.getByTestId('ar-group-work').click();
    await page.getByTestId('ar-page-map').click();
    await expect(page.locator('.wcard-head').first()).toBeVisible();
    await page.evaluate(() => document.fonts.ready.then(() => true));

    const all = await heads(page);

    expect(
      all.find((h) => h.name === 'dev-qa'),
      'a short-name card on the map'
    ).toBeTruthy();
    expect(
      all.filter((h) => h.gap > 0.5).map((h) => h.name),
      'chips not at the edge'
    ).toEqual([]);
  });
});

test.describe('Wall header: focusing a rig with the drawer open never changes its height (C74)', () => {
  for (const width of [1280, 1440]) {
    test(`at ${width}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await openWall(page);
      await page.getByTestId('rig-drawer-tab').click();
      await expect(page.getByTestId('rig-drawer-panel')).toBeVisible();

      const before = await headHeight(page);

      await page.locator(`[data-testid="drawer-rig"][data-rig-key="${RIG}"]`).first().click();
      await expect(page.getByTestId('ar-only-rig')).toBeVisible();
      await expect(page.getByTestId('rig-drawer-panel')).toBeVisible();

      expect(await headHeight(page), 'header height after the focus').toBe(before);

      // the chip sits on the title's line, so the filter row is never pushed down
      const title = (await page.locator('.ar-wall .ar-page-title').boundingBox())!;
      const chip = (await page.getByTestId('ar-only-rig').boundingBox())!;

      expect(chip.y, 'chip on the title row').toBeLessThan(title.y + title.height);

      await page.getByTestId('ar-only-rig').click();
      await expect(page.getByTestId('ar-only-rig')).toContainText('Showing only');
      expect(await headHeight(page), 'header height after Show only').toBe(before);
    });
  }
});
