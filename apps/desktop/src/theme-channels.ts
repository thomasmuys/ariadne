import { listen, type RendererIpc } from './bridge-ipc.ts';
import type { ThemeSource } from './theme.ts';

/** Main sends the chosen `ThemeSource` to windows when it changes. */
export const THEME_CHANNEL = 'ariadne:theme';
export const GET_THEME_CHANNEL = 'ariadne:get-theme';
/** A window picks Light, Dark or Follow system. */
export const SET_THEME_CHANNEL = 'ariadne:set-theme';

export interface ThemeApi {
  /** The chosen colour theme; the window's CSS follows it on its own. */
  getTheme(): Promise<ThemeSource>;
  onTheme(listener: (theme: ThemeSource) => void): () => void;
  setTheme(theme: ThemeSource): Promise<void>;
}

export function themeApi(ipc: RendererIpc): ThemeApi {
  return {
    getTheme: () => ipc.invoke(GET_THEME_CHANNEL) as Promise<ThemeSource>,
    onTheme: (listener) => listen(ipc, THEME_CHANNEL, listener),
    setTheme: (theme) => ipc.invoke(SET_THEME_CHANNEL, theme) as Promise<void>,
  };
}
