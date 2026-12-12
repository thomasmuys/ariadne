import { listen, type RendererIpc } from './bridge-ipc.ts';
import type { Appearance } from './appearance.ts';
import type { ThemeSource } from './theme.ts';

/** Main sends the chosen `ThemeSource` to windows when it changes. */
export const THEME_CHANNEL = 'ariadne:theme';
export const GET_THEME_CHANNEL = 'ariadne:get-theme';
/** A window picks Light, Dark or Follow system. */
export const SET_THEME_CHANNEL = 'ariadne:set-theme';

/** Main sends the chosen accent and contrast to windows when they change. */
export const APPEARANCE_CHANNEL = 'ariadne:appearance';
export const GET_APPEARANCE_CHANNEL = 'ariadne:get-appearance';
/** A window picks an accent and a contrast level. */
export const SET_APPEARANCE_CHANNEL = 'ariadne:set-appearance';

export interface ThemeApi {
  /** The chosen colour theme; the window's CSS follows it on its own. */
  getTheme(): Promise<ThemeSource>;
  onTheme(listener: (theme: ThemeSource) => void): () => void;
  setTheme(theme: ThemeSource): Promise<void>;
  /** The chosen accent and contrast; the window paints them itself. */
  getAppearance(): Promise<Appearance>;
  onAppearance(listener: (appearance: Appearance) => void): () => void;
  setAppearance(appearance: Appearance): Promise<void>;
}

export function themeApi(ipc: RendererIpc): ThemeApi {
  return {
    getTheme: () => ipc.invoke(GET_THEME_CHANNEL) as Promise<ThemeSource>,
    onTheme: (listener) => listen(ipc, THEME_CHANNEL, listener),
    setTheme: (theme) => ipc.invoke(SET_THEME_CHANNEL, theme) as Promise<void>,
    getAppearance: () =>
      ipc.invoke(GET_APPEARANCE_CHANNEL) as Promise<Appearance>,
    onAppearance: (listener) => listen(ipc, APPEARANCE_CHANNEL, listener),
    setAppearance: (appearance) =>
      ipc.invoke(SET_APPEARANCE_CHANNEL, appearance) as Promise<void>,
  };
}
