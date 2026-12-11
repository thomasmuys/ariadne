import type { RendererIpc } from '../bridge-ipc.ts';

/**
 * Whether Ariadne is the computer's default browser: `default`, `other` (some
 * other browser is), `unregistered` (Windows doesn't know Ariadne as a
 * browser: an app not installed by its installer) or `unsupported` (Linux).
 */
export type DefaultBrowserState =
  'default' | 'other' | 'unregistered' | 'unsupported';

/** What Make default did: opened the system's settings, or had the system ask. */
export type MakeDefaultResult = 'settings-opened' | 'asked';

/** A window asks for the `DefaultBrowserState`. */
export const DEFAULT_BROWSER_CHANNEL = 'ariadne:default-browser';
/** A window asks to make Ariadne the default browser (Settings › Browser). */
export const MAKE_DEFAULT_BROWSER_CHANNEL = 'ariadne:make-default-browser';

/** Settings › Browser's default browser line. */
export interface DefaultBrowserApi {
  getDefaultBrowser(): Promise<DefaultBrowserState>;
  /**
   * Opens Windows' Default apps page on Ariadne, where the user sets it as
   * default (`settings-opened`); macOS asks the user itself (`asked`).
   */
  makeDefaultBrowser(): Promise<MakeDefaultResult>;
}

export function defaultBrowserApi(ipc: RendererIpc): DefaultBrowserApi {
  return {
    getDefaultBrowser: () =>
      ipc.invoke(DEFAULT_BROWSER_CHANNEL) as Promise<DefaultBrowserState>,
    makeDefaultBrowser: () =>
      ipc.invoke(MAKE_DEFAULT_BROWSER_CHANNEL) as Promise<MakeDefaultResult>,
  };
}
