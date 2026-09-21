import { test, expect } from '@playwright/test';

test('appearance controls persist, scale text and keep actions usable', async ({
  page,
}, info) => {
  await page.goto('/');
  const appearance = page.getByRole('button', {
    name: 'Appearance',
    exact: true,
    includeHidden: true,
  });
  await appearance.focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Appearance' });
  const comfortable = dialog.getByRole('radio', {
    name: 'Comfortable',
    exact: true,
  });
  await expect(comfortable).toBeFocused();
  const contrast = await dialog.evaluate((el) => {
    const style = getComputedStyle(el);
    function luminance(color: string): number {
      const channels =
        color
          .match(/[\d.]+/g)
          ?.slice(0, 3)
          .map(Number) ?? [];
      return channels.reduce((sum, channel, index) => {
        const value = channel / 255;
        return (
          sum +
          (index === 0 ? 0.2126 : index === 1 ? 0.7152 : 0.0722) *
            (value <= 0.04045
              ? value / 12.92
              : ((value + 0.055) / 1.055) ** 2.4)
        );
      }, 0);
    }
    const ratio = (a: string, b: string) => {
      const first = luminance(a),
        second = luminance(b);
      return (
        (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05)
      );
    };
    const action = el.querySelector('.dialog-actions button');
    if (!action) throw new Error('Done button unavailable');
    const button = getComputedStyle(action);
    return {
      text: ratio(style.color, style.backgroundColor),
      action: ratio(button.color, button.backgroundColor),
      focus: ratio(button.backgroundColor, style.backgroundColor),
    };
  });
  expect(contrast.text).toBeGreaterThanOrEqual(4.5);
  expect(contrast.action).toBeGreaterThanOrEqual(4.5);
  expect(contrast.focus).toBeGreaterThanOrEqual(3);
  const standardSize = await page
    .locator('body')
    .evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  const comfortableHeight = await appearance.evaluate(
    (el) => el.getBoundingClientRect().height,
  );
  await page.keyboard.press('ArrowDown');
  await expect(
    dialog.getByRole('radio', { name: 'Compact', exact: true }),
  ).toBeChecked();
  await expect(
    dialog.getByRole('radio', { name: 'Compact', exact: true }),
  ).toBeFocused();
  const compactHeight = await appearance.evaluate(
    (el) => el.getBoundingClientRect().height,
  );
  expect(compactHeight).toBeLessThan(comfortableHeight);
  await dialog
    .getByRole('radio', { name: 'Extra large (150%)', exact: true })
    .check();
  await expect(page.locator('html')).toHaveAttribute(
    'data-text-size',
    'extra-large',
  );
  expect(
    await page
      .locator('body')
      .evaluate((el) => parseFloat(getComputedStyle(el).fontSize)),
  ).toBe(standardSize * 1.5);
  await expect(dialog.getByRole('status')).toHaveText(
    'Preferences saved on this device.',
  );
  await page.keyboard.press('Escape');
  await expect(appearance).toBeFocused();
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-density', 'compact');
  await expect(page.locator('html')).toHaveAttribute(
    'data-text-size',
    'extra-large',
  );
  for (const density of ['Compact', 'Comfortable']) {
    await appearance.click();
    await dialog.getByRole('radio', { name: density, exact: true }).check();
    for (const viewport of [
      { width: 1100, height: 800 },
      { width: 480, height: 400 },
      { width: 320, height: 400 },
    ]) {
      await page.setViewportSize(viewport);
      const done = dialog.getByRole('button', { name: 'Done', exact: true });
      const box = await done.boundingBox();
      expect(box).not.toBeNull();
      if (!box) throw new Error('Done button unavailable');
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.y).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
      expect(box.y + box.height).toBeLessThanOrEqual(viewport.height);
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
      await page.screenshot({
        path: info.outputPath(`${density}-${String(viewport.width)}.png`),
      });
    }
    await dialog.getByRole('button', { name: 'Done', exact: true }).click();
  }
  await page.setViewportSize({ width: 1100, height: 800 });
  await appearance.click();
  await dialog
    .getByRole('button', { name: 'Reset appearance', exact: true })
    .click();
  await expect(page.locator('html')).toHaveAttribute(
    'data-text-size',
    'standard',
  );
  await expect(page.locator('html')).toHaveAttribute(
    'data-density',
    'comfortable',
  );
});

test('unreadable preferences fall back and explicit reset recovers', async ({
  page,
}) => {
  await page.goto('/');
  await page.evaluate(() => {
    localStorage.setItem('ariadne.appearance.v1', '{broken');
  });
  await page.reload();
  await page.getByRole('button', { name: 'Appearance', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('could not be loaded');
  expect(
    await page.evaluate(() => localStorage.getItem('ariadne.appearance.v1')),
  ).toBe('{broken');
  await page
    .getByRole('button', { name: 'Reset appearance', exact: true })
    .click();
  await expect(page.getByRole('status')).toHaveText(
    'Preferences saved on this device.',
  );
});
