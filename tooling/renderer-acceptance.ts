import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import type { DesktopInspector } from './desktop-inspector.ts';

type Capture = (name: string, heading: string) => Promise<void>;

async function waitFor(
  inspector: DesktopInspector,
  expression: string,
  expected: unknown,
): Promise<void> {
  const deadline = Date.now() + 10_000;
  let actual: unknown;
  do {
    actual = await inspector.renderer(expression);
    if (JSON.stringify(actual) === JSON.stringify(expected)) return;
    await delay(30);
  } while (Date.now() < deadline);
  assert.deepEqual(actual, expected, expression);
}

async function key(
  inspector: DesktopInspector,
  keyCode: string,
  shift = false,
): Promise<void> {
  const event = { keyCode, modifiers: shift ? ['shift'] : [] };
  await inspector.evaluate(
    `globalThis.__smokeWindow.focus();
    globalThis.__smokeWindow.webContents.sendInputEvent(${JSON.stringify({ ...event, type: 'keyDown' })});
    ${['Return', 'Space'].includes(keyCode) ? `globalThis.__smokeWindow.webContents.sendInputEvent(${JSON.stringify({ ...event, type: 'char', keyCode: keyCode === 'Space' ? ' ' : keyCode })});` : ''}
    globalThis.__smokeWindow.webContents.sendInputEvent(${JSON.stringify({ ...event, type: 'keyUp' })}); undefined`,
  );
  // Input crosses the browser/renderer boundary before React commits the result.
  await delay(40);
}

async function tabTo(
  inspector: DesktopInspector,
  selector: string,
): Promise<void> {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    if (
      (await inspector.renderer(
        `document.activeElement?.matches(${JSON.stringify(selector)})`,
      )) === true
    )
      return;
    await key(inspector, 'Tab');
  }
  assert.fail(`Keyboard Tab did not reach ${selector}`);
}

const focusText = 'document.activeElement?.textContent?.trim()';
const dialogPresent = 'document.querySelector("[role=dialog]") !== null';
const menuPresent = 'document.querySelector("[role=menu]") !== null';

async function helpFocus(inspector: DesktopInspector): Promise<void> {
  await waitFor(
    inspector,
    'document.activeElement?.matches(".help-trigger")',
    true,
  );
}

async function openHelp(
  inspector: DesktopInspector,
  about = false,
): Promise<void> {
  await helpFocus(inspector);
  await key(inspector, 'Return');
  await waitFor(inspector, focusText, 'Keyboard guide');
  if (about) {
    await key(inspector, 'Down');
    await waitFor(inspector, focusText, 'About Ariadne');
  }
  await key(inspector, 'Return');
  await waitFor(inspector, dialogPresent, true);
  await waitFor(inspector, menuPresent, false);
  await waitFor(inspector, focusText, 'Close');
  assert.deepEqual(
    await inspector.renderer(`(() => {
      const dialog = document.querySelector('[role=dialog]');
      return {
        title: document.getElementById(dialog.getAttribute('aria-labelledby'))?.textContent,
        description: Boolean(document.getElementById(dialog.getAttribute('aria-describedby'))?.textContent?.trim()),
        backgroundHidden: document.querySelector('#app')?.getAttribute('aria-hidden'),
        focusedInside: dialog.contains(document.activeElement)
      };
    })()`),
    {
      title: about ? 'About Ariadne' : 'Keyboard guide',
      description: true,
      backgroundHidden: 'true',
      focusedInside: true,
    },
  );
}

async function trap(inspector: DesktopInspector): Promise<unknown> {
  const controls = await inspector.renderer(`(() => {
    const dialog = document.querySelector('[role=dialog]');
    return Array.from(dialog.querySelectorAll('button,a[href],input,select,textarea,[tabindex]'))
      .filter(element => element.tabIndex >= 0 && !element.disabled && element.getClientRects().length)
      .map(element => element.textContent.trim());
  })()`);
  assert.ok(Array.isArray(controls) && controls.length > 0);
  const forward: unknown[] = [];
  const reverse: unknown[] = [];
  for (const sequence of [forward, reverse]) {
    for (let step = 0; step < controls.length + 1; step += 1) {
      await key(inspector, 'Tab', sequence === reverse);
      assert.equal(
        await inspector.renderer(
          'document.querySelector("[role=dialog]").contains(document.activeElement)',
        ),
        true,
        'Modal Tab focus escaped into background content',
      );
      sequence.push(await inspector.renderer(focusText));
    }
    assert.equal(sequence[0], sequence.at(-1), 'Modal focus did not wrap');
    assert.equal(new Set(sequence).size, controls.length);
  }
  return { controls, forward, reverse };
}

// Sample rendered colors rather than trusting that token names imply contrast.
// The renderer program rejects unsupported color syntax instead of guessing.
async function contrast(inspector: DesktopInspector): Promise<unknown> {
  return inspector.renderer(String.raw`(() => {
    const color = value => {
      const channels = value.match(/^rgba?\(([^)]+)\)$/)?.[1].split(',').map(Number);
      if (!channels || channels.length < 3 || channels.some(channel => !Number.isFinite(channel))) throw new Error('Unsupported computed color: ' + value);
      return [channels[0], channels[1], channels[2], channels[3] ?? 1];
    };
    const over = (foreground, background) => foreground.slice(0, 3).map((channel, index) => channel * foreground[3] + background[index] * (1 - foreground[3]));
    const background = element => {
      const parents = []; for (let current = element; current; current = current.parentElement) parents.unshift(current);
      return parents.reduce((result, current) => over(color(getComputedStyle(current).backgroundColor), result), [255,255,255]);
    };
    const luminance = rgb => rgb.map(channel => channel / 255).map(channel => channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4).reduce((sum, channel, index) => sum + channel * [0.2126, 0.7152, 0.0722][index], 0);
    const ratio = (a, b) => (Math.max(luminance(a), luminance(b)) + 0.05) / (Math.min(luminance(a), luminance(b)) + 0.05);
    const surface = document.querySelector('[role=dialog]') ?? document.querySelector('[role=menu]') ?? document;
    const samples = Array.from(surface.querySelectorAll('h1,h2,p,a,button,dt,dd,[role=menuitem],.eyebrow,.brand')).filter(element => {
      const bounds = element.getBoundingClientRect(); const style = getComputedStyle(element);
      return element.textContent.trim() && bounds.width && bounds.height && bounds.bottom > 0 && bounds.top < innerHeight && style.visibility === 'visible';
    }).map(element => {
      const style = getComputedStyle(element); const bg = background(element); const fg = over(color(style.color), bg);
      const minimum = parseFloat(style.fontSize) >= 24 || (parseFloat(style.fontSize) >= 18.6667 && Number(style.fontWeight) >= 700) ? 3 : 4.5;
      return { text: element.textContent.trim(), foreground: fg, background: bg, ratio: ratio(fg, bg), minimum };
    });
    if (!samples.length) throw new Error('No rendered contrast samples');
    for (const sample of samples) if (sample.ratio < sample.minimum) throw new Error('Insufficient text contrast: ' + JSON.stringify(sample));
    const focused = document.activeElement; const style = getComputedStyle(focused);
    let focus = null;
    if (focused.matches(':focus-visible')) {
      if (style.outlineStyle === 'none' || parseFloat(style.outlineWidth) <= 0) throw new Error('Visible keyboard focus has no outline');
      const bg = background(focused.parentElement ?? focused); const outline = over(color(style.outlineColor), bg);
      focus = { color: outline, background: bg, ratio: ratio(outline, bg), width: style.outlineWidth, offset: style.outlineOffset };
      if (focus.ratio < 3) throw new Error('Insufficient focus contrast: ' + JSON.stringify(focus));
    }
    return { samples, focus };
  })()`);
}

async function layout(inspector: DesktopInspector): Promise<unknown> {
  const measurement = await inspector.renderer(`(() => {
    const surface = document.querySelector('[role=dialog]') ?? document;
    const active = document.activeElement;
    const bounds = active.getBoundingClientRect();
    const style = getComputedStyle(active);
    const ring = active.matches(':focus-visible') ? Math.max(0, parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset)) : 0;
    const focus = { text: active.textContent.trim(), top: bounds.top - ring, bottom: bounds.bottom + ring, left: bounds.left - ring, right: bounds.right + ring, clips: [] };
    let visible = focus.top >= 0 && focus.bottom <= innerHeight && focus.left >= 0 && focus.right <= innerWidth;
    for (let parent = active.parentElement; parent; parent = parent.parentElement) {
      const css = getComputedStyle(parent); const clip = parent.getBoundingClientRect();
      if (['auto','scroll','hidden','clip'].includes(css.overflowY)) {
        focus.clips.push({element:parent.className,top:clip.top,bottom:clip.bottom});
        visible = visible && focus.top >= clip.top && focus.bottom <= clip.bottom;
      }
    }
    return {
      width: innerWidth, height: innerHeight, documentWidth: document.documentElement.scrollWidth,
      focus: {...focus, visible},
      controls: Array.from(surface.querySelectorAll('button,a[href]')).filter(element => {
        const bounds = element.getBoundingClientRect(); return bounds.width && bounds.height && bounds.bottom > 0 && getComputedStyle(element).visibility === 'visible';
      }).map(element => { const bounds = element.getBoundingClientRect(); return {text:element.textContent.trim(),left:bounds.left,right:bounds.right,width:bounds.width}; })
    };
  })()`);
  assert.ok(measurement && typeof measurement === 'object');
  assert.ok('width' in measurement && typeof measurement.width === 'number');
  assert.ok(
    'documentWidth' in measurement &&
      typeof measurement.documentWidth === 'number',
  );
  assert.ok(
    measurement.documentWidth <= measurement.width + 1,
    `Horizontal overflow: ${JSON.stringify(measurement)}`,
  );
  assert.ok('controls' in measurement && Array.isArray(measurement.controls));
  const controls: unknown[] = measurement.controls;
  for (const control of controls) {
    assert.ok(control && typeof control === 'object');
    assert.ok('left' in control && typeof control.left === 'number');
    assert.ok('right' in control && typeof control.right === 'number');
    assert.ok(
      control.left >= -1 && control.right <= measurement.width + 1,
      `Control clipped horizontally: ${JSON.stringify(control)}`,
    );
  }
  assert.ok(
    'focus' in measurement &&
      measurement.focus &&
      typeof measurement.focus === 'object',
  );
  assert.ok(
    'visible' in measurement.focus && measurement.focus.visible === true,
    `Focused control or its outline is outside the visible scrollport: ${JSON.stringify(measurement)}`,
  );
  return measurement;
}

export async function exerciseRenderer(
  inspector: DesktopInspector,
  capture: Capture,
  observations: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  observations.status = 'incomplete';
  await inspector.renderer(
    'document.querySelector(".skip-link").focus(); undefined',
  );
  const originalHash = await inspector.renderer('location.hash');
  await key(inspector, 'Return');
  await waitFor(inspector, 'document.activeElement?.id', 'content');
  assert.equal(await inspector.renderer('location.hash'), originalHash);
  await inspector.renderer(
    'document.querySelector(".skip-link").focus(); undefined',
  );
  await tabTo(inspector, '.help-trigger');
  observations.workspaceContrast = await contrast(inspector);
  await capture('workspace-keyboard-focus.png', 'Workspace');
  await key(inspector, 'Return');
  await waitFor(inspector, focusText, 'Keyboard guide');
  observations.menuContrast = await contrast(inspector);
  await capture('help-menu.png', 'Workspace');
  for (const [pressed, text] of [
    ['Down', 'About Ariadne'],
    ['Up', 'Keyboard guide'],
    ['End', 'About Ariadne'],
    ['Home', 'Keyboard guide'],
  ]) {
    assert.ok(pressed && text);
    await key(inspector, pressed);
    await waitFor(inspector, focusText, text);
  }
  await key(inspector, 'Escape');
  await waitFor(inspector, menuPresent, false);
  await helpFocus(inspector);
  await key(inspector, 'Space');
  await waitFor(inspector, focusText, 'Keyboard guide');
  await key(inspector, 'Escape');
  await helpFocus(inspector);
  await openHelp(inspector);
  observations.dialogTrap = await trap(inspector);
  observations.dialogContrast = await contrast(inspector);
  await capture('keyboard-guide.png', 'Workspace');
  await key(inspector, 'Escape');
  await waitFor(inspector, dialogPresent, false);
  await helpFocus(inspector);
  await openHelp(inspector, true);
  await capture('about-dialog.png', 'Workspace');
  await key(inspector, 'Return');
  await waitFor(inspector, dialogPresent, false);
  await helpFocus(inspector);
  observations.menuKeyboard =
    'Enter/Space open, arrows/Home/End navigate, Escape restores Help; both items open named modal; Escape and Close restore Help';

  const sizes: unknown[] = [];
  await inspector.evaluate(
    'globalThis.__uiOriginalBounds = globalThis.__smokeWindow.getBounds(); globalThis.__uiOriginalMinimum = globalThis.__smokeWindow.getMinimumSize(); undefined',
  );
  try {
    for (const width of [480, 320]) {
      // 320 is a deliberate CSS stress case below the production minimum 480.
      // This modifies only the disposable test window, not application policy.
      await inspector.evaluate(
        `globalThis.__smokeWindow.setMinimumSize(320,400); globalThis.__smokeWindow.setContentSize(${String(width)},800); undefined`,
      );
      await waitFor(inspector, 'innerWidth', width);
      sizes.push({ width, workspace: await layout(inspector) });
      await capture(`workspace-${String(width)}.png`, 'Workspace');
      await tabTo(inspector, '.navigation-trigger');
      await key(inspector, 'Return');
      await waitFor(inspector, dialogPresent, true);
      observations[`navigationTrap${String(width)}`] = await trap(inspector);
      observations[`navigationLayout${String(width)}`] =
        await layout(inspector);
      observations[`navigationContrast${String(width)}`] =
        await contrast(inspector);
      await capture(`navigation-${String(width)}.png`, 'Workspace');
      await key(inspector, 'Escape');
      await waitFor(inspector, dialogPresent, false);
      await waitFor(
        inspector,
        'document.activeElement?.matches(".navigation-trigger")',
        true,
      );
      await tabTo(inspector, '.help-trigger');
      await openHelp(inspector);
      sizes.push({ width, dialog: await layout(inspector) });
      await capture(`guide-${String(width)}.png`, 'Workspace');
      await key(inspector, 'Escape');
      await helpFocus(inspector);
    }
    await inspector.evaluate(
      'globalThis.__smokeWindow.setContentSize(480,800); undefined',
    );
    await waitFor(inspector, 'innerWidth', 480);
    await tabTo(inspector, '.navigation-trigger');
    await key(inspector, 'Return');
    await waitFor(inspector, dialogPresent, true);
    await inspector.evaluate(
      'globalThis.__smokeWindow.setContentSize(1120,800); undefined',
    );
    await waitFor(inspector, 'innerWidth', 1120);
    await waitFor(
      inspector,
      'getComputedStyle(document.querySelector(".navigation-trigger")).display',
      'none',
    );
    await key(inspector, 'Escape');
    await waitFor(inspector, dialogPresent, false);
    await waitFor(
      inspector,
      'document.activeElement?.matches(".sidebar nav a")',
      true,
    );
    observations.navigationBreakpointDismissal = await layout(inspector);
    await capture('navigation-breakpoint-dismissed.png', 'Workspace');
    // The note-creation button precedes the editor and welcome samples.
    await key(inspector, 'Tab');
    await waitFor(
      inspector,
      'document.activeElement?.textContent?.trim()',
      'New note',
    );
    for (const tag of ['SELECT', 'INPUT', 'TEXTAREA', 'BUTTON']) {
      await key(inspector, 'Tab');
      await waitFor(inspector, 'document.activeElement?.tagName', tag);
    }
    await waitFor(
      inspector,
      'document.activeElement?.textContent?.trim()',
      'Create',
    );
    await key(inspector, 'Tab');
    await waitFor(
      inspector,
      'document.activeElement?.getAttribute("href")',
      '#/items/editor-proof',
    );
    await key(inspector, 'Tab');
    await waitFor(
      inspector,
      'document.activeElement?.getAttribute("href")',
      '#/items/sample-01',
    );
    observations.navigationBreakpointNextTab = await layout(inspector);
    await capture('navigation-breakpoint-next-tab.png', 'Workspace');
    await tabTo(inspector, '.help-trigger');
    await inspector.evaluate(
      'globalThis.__smokeWindow.setContentSize(1120,800); globalThis.__smokeWindow.webContents.setZoomFactor(2); undefined',
    );
    await waitFor(inspector, 'innerWidth', 560);
    observations.zoom200 = await layout(inspector);
    await capture('workspace-200-percent.png', 'Workspace');
    await openHelp(inspector);
    await capture('guide-200-percent.png', 'Workspace');
    observations.zoom200Dialog = await layout(inspector);
    observations.zoom200Trap = await trap(inspector);
    await key(inspector, 'Tab', true);
    await waitFor(
      inspector,
      'document.activeElement?.getAttribute("aria-label")',
      'Help details',
    );
    observations.zoom200Region = await layout(inspector);
    await key(inspector, 'PageDown');
    await waitFor(
      inspector,
      'document.querySelector(".dialog-body").scrollTop > 0',
      true,
    );
    observations.zoom200Scroll = await inspector.renderer(
      '({top:document.querySelector(".dialog-body").scrollTop,height:document.querySelector(".dialog-body").clientHeight,content:document.querySelector(".dialog-body").scrollHeight})',
    );
    await capture('guide-200-percent-scrolled.png', 'Workspace');
    await key(inspector, 'Home');
    await waitFor(
      inspector,
      'document.querySelector(".dialog-body").scrollTop',
      0,
    );
    await key(inspector, 'Tab');
    await waitFor(inspector, focusText, 'Close');
    await key(inspector, 'Escape');
    await helpFocus(inspector);
  } finally {
    await inspector.evaluate(
      'globalThis.__smokeWindow.webContents.setZoomFactor(1); globalThis.__smokeWindow.setMinimumSize(...globalThis.__uiOriginalMinimum); globalThis.__smokeWindow.setBounds(globalThis.__uiOriginalBounds); undefined',
    );
  }
  observations.sizes = sizes;
  observations.viewportMethod =
    '480 CSS pixels exercises the supported desktop width; 320 temporarily lowers only the disposable test window minimum below production 480. 200% is Chromium zoom at 1120 content pixels. Original zoom, bounds and minimum restored.';

  await tabTo(inspector, 'a[href="#/items/sample-01"]');
  await key(inspector, 'Return');
  await waitFor(
    inspector,
    'document.querySelector("h1")?.textContent',
    'A place to begin',
  );
  await waitFor(inspector, 'document.activeElement?.tagName', 'H1');
  assert.equal(await inspector.renderer('location.hash'), '#/items/sample-01');
  await inspector.renderer('history.back(); undefined');
  await waitFor(
    inspector,
    'document.querySelector("h1")?.textContent',
    'Workspace',
  );
  await waitFor(
    inspector,
    'document.activeElement?.getAttribute("href")',
    '#/items/sample-01',
  );
  await inspector.renderer('history.forward(); undefined');
  await waitFor(
    inspector,
    'document.querySelector("h1")?.textContent',
    'A place to begin',
  );
  await inspector.renderer('location.reload(); undefined');
  await waitFor(
    inspector,
    'document.querySelector("h1")?.textContent',
    'A place to begin',
  );
  assert.equal(await inspector.renderer('location.hash'), '#/items/sample-01');
  for (const hash of ['#/items/unknown', '#/items/%ZZ']) {
    await inspector.renderer(
      `location.hash = ${JSON.stringify(hash)}; undefined`,
    );
    await waitFor(
      inspector,
      'document.querySelector("h1")?.textContent',
      'Item unavailable',
    );
    await waitFor(inspector, 'document.activeElement?.tagName', 'H1');
  }
  await capture('unavailable.png', 'Item unavailable');
  await inspector.renderer('location.hash = "#/"; undefined');
  await waitFor(
    inspector,
    'document.querySelector("h1")?.textContent',
    'Workspace',
  );
  observations.routes =
    'Keyboard stable item activation; Back restores invoking link; Forward and reload preserve identity; unknown and malformed IDs focus unavailable heading; Skip to content preserves fragment';
  observations.status = 'passed';
  return observations;
}
