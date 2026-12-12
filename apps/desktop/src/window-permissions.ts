import { isPlayerUrl } from './web-links.ts';

/**
 * Whether the windows' web session grants a permission. Only two are: a
 * video player in a page may go fullscreen, and the app's own window may
 * list the computer's fonts (Settings › Appearance › Page font), from its
 * main frame only. Everything else is refused.
 */
export function grantsWindowPermission(
  permission: string,
  details: { requestingUrl: string; isMainFrame: boolean },
  isAppWindow: boolean,
): boolean {
  if (permission === 'fullscreen') return isPlayerUrl(details.requestingUrl);
  if (permission === 'local-fonts') return isAppWindow && details.isMainFrame;
  return false;
}
