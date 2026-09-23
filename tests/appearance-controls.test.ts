// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { AppearanceControls } from '../src/renderer/appearance-controls.tsx';
import {
  AppearanceValidationError,
  defaultAppearance,
} from '../src/contracts/index.ts';
import { writeAppearance } from '../src/renderer/appearance.ts';

it('keeps a failed selection usable and retries saving through the bridge', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const save = vi
    .fn()
    .mockRejectedValueOnce(new Error('unavailable'))
    .mockResolvedValue(undefined);
  Object.defineProperty(window, 'ariadne', {
    configurable: true,
    value: {
      getAppearance: () => Promise.resolve(defaultAppearance),
      setAppearance: save,
    },
  });
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  try {
    await act(async () => {
      await Promise.resolve();
      root.render(createElement(AppearanceControls));
    });
    await act(async () => {
      await Promise.resolve();
      container.querySelector('button')?.click();
    });
    await act(async () => {
      await Promise.resolve();
      document
        .querySelector<HTMLInputElement>('input[value="compact"]')
        ?.click();
    });
    expect(document.documentElement.dataset.density).toBe('compact');
    expect(document.querySelector('[role="status"]')?.textContent).toContain(
      'could not be saved',
    );
    const retry = Array.from(document.querySelectorAll('button')).find(
      (button) => button.textContent === 'Retry saving',
    );
    expect(retry).toBeDefined();
    await act(async () => {
      await Promise.resolve();
      retry?.click();
    });
    expect(save).toHaveBeenCalledTimes(2);
    expect(document.querySelector('[role="status"]')?.textContent).toContain(
      'Preferences saved',
    );
  } finally {
    await act(async () => {
      await Promise.resolve();
      root.unmount();
    });
    container.remove();
    Reflect.deleteProperty(window, 'ariadne');
    delete document.documentElement.dataset.density;
    delete document.documentElement.dataset.textSize;
    vi.unstubAllGlobals();
  }
});

it('maps a structured bridge validation result to a local save error', async () => {
  const fieldErrors = [
    {
      code: 'format' as const,
      path: 'density',
      message: 'This field has an invalid format.',
    },
  ];
  Object.defineProperty(window, 'ariadne', {
    configurable: true,
    value: {
      setAppearance: () =>
        Promise.resolve({
          status: 'invalid',
          reason: 'Invalid appearance request',
          fieldErrors,
        }),
    },
  });
  try {
    await expect(writeAppearance(defaultAppearance)).rejects.toMatchObject({
      name: 'AppearanceValidationError',
      fieldErrors,
    });
    await expect(writeAppearance(defaultAppearance)).rejects.toBeInstanceOf(
      AppearanceValidationError,
    );
  } finally {
    Reflect.deleteProperty(window, 'ariadne');
  }
});
