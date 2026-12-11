import type { DefaultBrowserState } from '../../browser-tabs/default-browser-channels.ts';
import type { AriadneBridge } from '../../ipc.ts';
import { button, el } from '../dom.ts';
import { errorText } from '../error-text.ts';
import type { SettingsPart } from '../settings/settings-section.ts';
import { latestAnswer } from '../latest-answer.ts';

const STATUS: Record<Exclude<DefaultBrowserState, 'unsupported'>, string> = {
  default:
    'Ariadne is your default browser: links you click in other apps open in a new tab here.',
  other:
    'Another browser is your default. Make Ariadne the default and links you click in other apps, such as Outlook, Teams or Slack, open in a new tab here.',
  unregistered:
    'This copy of Ariadne wasn’t set up by its installer, so Windows doesn’t list it as a browser. Install Ariadne with its installer to make it your default.',
};

/** What to do once Windows' Default apps page is open. */
const WINDOWS_STEP =
  'In the Windows Settings page that opened, choose Set default at the top. Ariadne shows the change when you come back.';

/**
 * Settings > Browser's default browser line: whether Ariadne is the default,
 * and a Make default button that opens the system's own page for it (only
 * the user may choose the default browser). Checks again whenever the
 * window comes back to the front, since the choice is made outside the app.
 * Hidden where Ariadne can't be a default browser (Linux).
 */
export function mountDefaultBrowserSetting(
  root: HTMLElement,
  api: Pick<AriadneBridge, 'getDefaultBrowser' | 'makeDefaultBrowser'>,
): SettingsPart {
  const status = el('p', { className: 'settings-status' });
  const make = button('Make default', () => {
    message.hidden = true;
    api.makeDefaultBrowser().then(
      (result) => {
        if (result !== 'settings-opened') return;
        note.textContent = WINDOWS_STEP;
        note.hidden = false;
      },
      (error: unknown) => {
        message.textContent = errorText(error);
        message.hidden = false;
      },
    );
  });
  const actions = el(
    'div',
    { className: 'settings-actions', hidden: true },
    make,
  );
  const note = el('p', { className: 'settings-intro', hidden: true });
  const message = el('p', { className: 'settings-browser-error' });
  message.setAttribute('role', 'alert');
  message.hidden = true;
  const part = el(
    'div',
    {
      className: 'settings-default-browser',
      id: 'browser-default',
      hidden: true,
    },
    el('h3', { className: 'settings-subhead', textContent: 'Default browser' }),
    status,
    actions,
    note,
    message,
  );
  root.append(part);

  /** Only the newest check's answer is shown. */
  const checks = latestAnswer();
  function check(): void {
    const asked = checks.ask();
    api.getDefaultBrowser().then(
      (state) => {
        if (asked.stale()) return;
        message.hidden = true;
        part.hidden = state === 'unsupported';
        if (state === 'unsupported') return;
        status.textContent = STATUS[state];
        actions.hidden = state !== 'other';
        if (state !== 'other') note.hidden = true;
      },
      (error: unknown) => {
        if (asked.stale()) return;
        part.hidden = false;
        actions.hidden = true;
        status.textContent = '';
        message.textContent = errorText(error);
        message.hidden = false;
      },
    );
  }

  const onFocus = () => {
    if (root.isConnected && root.offsetParent !== null) check();
  };
  window.addEventListener('focus', onFocus);
  return { show: check };
}
