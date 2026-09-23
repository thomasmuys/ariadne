import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';

async function tabTo(page: Page, target: Locator): Promise<void> {
  for (let step = 0; step < 40; step += 1) {
    if (await target.evaluate((element) => element === document.activeElement))
      return;
    await page.keyboard.press('Tab');
  }
  throw new Error(`Tab did not reach ${target.toString()}`);
}

async function expectVisibleKeyboardFocus(target: Locator): Promise<void> {
  await expect(target).toBeFocused();
  const focus = await target.evaluate((element) => {
    const style = getComputedStyle(element);
    return {
      visible: element.matches(':focus-visible'),
      outlineStyle: style.outlineStyle,
      outlineWidth: parseFloat(style.outlineWidth),
    };
  });
  expect(focus.visible).toBe(true);
  expect(focus.outlineStyle).not.toBe('none');
  expect(focus.outlineWidth).toBeGreaterThanOrEqual(2);
}

async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
}

async function expectReachableAction(
  page: Page,
  action: Locator,
): Promise<void> {
  await expectNoHorizontalOverflow(page);
  await tabTo(page, action);
  await expectVisibleKeyboardFocus(action);
  const box = await action.boundingBox();
  expect(box).not.toBeNull();
  if (!box) return;
  const viewport = page.viewportSize();
  expect(viewport).not.toBeNull();
  if (!viewport) return;
  const focusClearance = await action.evaluate((element) => {
    const style = getComputedStyle(element);
    return parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset);
  });
  expect(box.x - focusClearance).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width + focusClearance).toBeLessThanOrEqual(
    viewport.width,
  );
  expect(box.y - focusClearance).toBeGreaterThanOrEqual(0);
  expect(box.y + box.height + focusClearance).toBeLessThanOrEqual(
    viewport.height,
  );
}

test('keyboard and accessible names carry the sample routes and recovery', async ({
  page,
}) => {
  await page.goto('/');
  const main = page.getByRole('main');
  const workspaceHeading = main.getByRole('heading', {
    name: 'Workspace',
    level: 1,
  });
  await expect(workspaceHeading).toBeFocused();
  await expect(
    page.getByRole('navigation', { name: 'Main' }).getByRole('link', {
      name: 'Workspace',
    }),
  ).toHaveAttribute('aria-current', 'page');

  const editorLink = main.getByRole('link', { name: 'Try the editor sample' });
  await tabTo(page, editorLink);
  await expectVisibleKeyboardFocus(editorLink);
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/#\/items\/editor-proof$/);
  await expect(
    main.getByRole('heading', { name: 'A little room to write', level: 1 }),
  ).toBeFocused();
  const formatting = main.getByRole('group', { name: 'Text formatting' });
  await expect(
    formatting.getByRole('button', { name: 'Bold' }),
  ).toHaveAttribute('aria-pressed', 'false');
  await expect(
    formatting.getByRole('button', { name: 'Add row' }),
  ).toBeDisabled();
  const editor = main.getByRole('textbox', { name: 'Sample note editor' });
  await expect(editor).toHaveAttribute('aria-multiline', 'true');
  await tabTo(page, editor);
  await expectVisibleKeyboardFocus(editor);
  await page.keyboard.type(' A keyboard draft.');
  await expect(main.getByRole('status')).toContainText(
    'Local changes · not saved',
  );
  await tabTo(page, main.getByRole('link', { name: 'Return to Workspace' }));
  await page.keyboard.press('Enter');
  await expect(workspaceHeading).toBeVisible();
  await expect(editorLink).toBeFocused();

  const readLink = main.getByRole('link', { name: 'A place to begin' });
  await tabTo(page, readLink);
  await expectVisibleKeyboardFocus(readLink);
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/#\/items\/sample-01$/);
  await expect(
    main.getByRole('heading', { name: 'A place to begin', level: 1 }),
  ).toBeFocused();
  await expect(main.getByText('Sample note · Read-only')).toBeVisible();
  await tabTo(page, main.getByRole('link', { name: 'Return to Workspace' }));
  await page.keyboard.press('Enter');
  await expect(workspaceHeading).toBeVisible();
  await expect(readLink).toBeFocused();

  const recoveryLink = main.getByRole('link', {
    name: 'Open recovery example',
  });
  await tabTo(page, recoveryLink);
  await expectVisibleKeyboardFocus(recoveryLink);
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/#\/items\/sample-02$/);
  await expect(
    main.getByRole('heading', {
      name: 'This page could not be loaded',
      level: 1,
    }),
  ).toBeFocused();
  await expect(main.getByRole('alert')).toContainText(
    'Your content has not been changed.',
  );
  const retry = main.getByRole('button', { name: 'Retry' });
  await tabTo(page, retry);
  await expectVisibleKeyboardFocus(retry);
  await page.keyboard.press('Enter');
  await expect(
    main.getByRole('heading', { name: 'Back on track', level: 1 }),
  ).toBeFocused();
  await tabTo(page, main.getByRole('link', { name: 'Return to Workspace' }));
  await page.keyboard.press('Enter');
  await expect(workspaceHeading).toBeVisible();
  await expect(recoveryLink).toBeFocused();
});

test('unavailable item has a keyboard route back to Workspace', async ({
  page,
}) => {
  await page.goto('/#/items/missing-item');
  const main = page.getByRole('main');
  await expect(
    main.getByRole('heading', { name: 'Item unavailable', level: 1 }),
  ).toBeFocused();
  const returnLink = main.getByRole('link', { name: 'Return to Workspace' });
  await tabTo(page, returnLink);
  await expectVisibleKeyboardFocus(returnLink);
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/#\/$/);
  await expect(
    main.getByRole('heading', { name: 'Workspace', level: 1 }),
  ).toBeFocused();
});

test('scaled narrow and short layouts keep sample recovery reachable', async ({
  page,
}) => {
  await page.goto('/');
  const standardSize = await page
    .locator('body')
    .evaluate((element) => parseFloat(getComputedStyle(element).fontSize));
  const appearance = page.getByRole('button', { name: 'Appearance' });
  await tabTo(page, appearance);
  await expectVisibleKeyboardFocus(appearance);
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Appearance' });
  await expect(
    dialog.getByRole('radio', { name: 'Comfortable' }),
  ).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(
    dialog.getByRole('radio', { name: 'Standard (100%)' }),
  ).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(
    dialog.getByRole('radio', { name: 'Large (125%)' }),
  ).toBeChecked();
  await page.keyboard.press('ArrowDown');
  await expect(
    dialog.getByRole('radio', { name: 'Extra large (150%)' }),
  ).toBeChecked();
  await expect(page.locator('html')).toHaveAttribute(
    'data-text-size',
    'extra-large',
  );
  expect(
    await page
      .locator('body')
      .evaluate((element) => parseFloat(getComputedStyle(element).fontSize)),
  ).toBe(standardSize * 1.5);
  await page.keyboard.press('Escape');
  await expect(appearance).toBeFocused();

  await page.setViewportSize({ width: 320, height: 800 });
  await expectNoHorizontalOverflow(page);
  const navigation = page.getByRole('button', { name: 'Open navigation' });
  await tabTo(page, navigation);
  await expectVisibleKeyboardFocus(navigation);
  await page.keyboard.press('Enter');
  const navigationDialog = page.getByRole('dialog', { name: 'Navigation' });
  await expect(
    navigationDialog
      .getByRole('navigation', { name: 'Main' })
      .getByRole('link', { name: 'Workspace' }),
  ).toHaveAttribute('aria-current', 'page');
  await expectNoHorizontalOverflow(page);
  await page.keyboard.press('Escape');
  await expectVisibleKeyboardFocus(navigation);

  const main = page.getByRole('main');
  const editorLink = main.getByRole('link', { name: 'Try the editor sample' });
  await tabTo(page, editorLink);
  await expectVisibleKeyboardFocus(editorLink);
  await page.keyboard.press('Enter');
  await expect(
    main.getByRole('heading', { name: 'A little room to write', level: 1 }),
  ).toBeFocused();
  await expectNoHorizontalOverflow(page);
  for (const button of await main
    .getByRole('group', { name: 'Text formatting' })
    .getByRole('button')
    .all()) {
    const box = await button.boundingBox();
    expect(box).not.toBeNull();
    if (!box) continue;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(320);
  }

  const returnLink = main.getByRole('link', { name: 'Return to Workspace' });
  await expectReachableAction(page, returnLink);
  await page.keyboard.press('Enter');
  const recoveryLink = main.getByRole('link', {
    name: 'Open recovery example',
  });
  await expectReachableAction(page, recoveryLink);
  await page.keyboard.press('Enter');
  await expect(
    main.getByRole('heading', {
      name: 'This page could not be loaded',
      level: 1,
    }),
  ).toBeFocused();
  const retry = main.getByRole('button', { name: 'Retry' });
  await expectReachableAction(page, retry);
  await page.keyboard.press('Enter');
  await expect(
    main.getByRole('heading', { name: 'Back on track', level: 1 }),
  ).toBeFocused();
  await expectReachableAction(page, returnLink);
  await page.keyboard.press('Enter');
  await expect(recoveryLink).toBeFocused();

  await tabTo(page, appearance);
  await page.keyboard.press('Enter');
  await expect(
    dialog.getByRole('radio', { name: 'Comfortable' }),
  ).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(dialog.getByRole('radio', { name: 'Compact' })).toBeChecked();
  await page.keyboard.press('Tab');
  await page.keyboard.press('ArrowUp');
  await expect(
    dialog.getByRole('radio', { name: 'Large (125%)' }),
  ).toBeChecked();
  await page.keyboard.press('Escape');
  await expect(appearance).toBeFocused();
  await page.setViewportSize({ width: 320, height: 400 });
  await expectReachableAction(page, recoveryLink);
  await page.keyboard.press('Enter');
  await expectNoHorizontalOverflow(page);
  await expectReachableAction(page, returnLink);
});
