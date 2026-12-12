import { keyLabel } from '../commands/registry.ts';
import { el } from '../dom.ts';
import { setIcon } from '../icons.ts';
import type { MainViewPlugin } from '../main-view.ts';
import { $, isMac } from '../shell.ts';
import { countWords, followNeedsYouCount } from './count.ts';
import { createNeedsYouView } from './needs-you-view.ts';

/** Opens Needs you from anywhere: Ctrl+Shift+U (⇧⌘U on macOS). */
const OPEN_KEY = 'shift+u';

/**
 * Needs you in the main window: a rail button under Home with the count of
 * what waits (the same in every window), Ctrl+Shift+U and Open Needs you in
 * the palette. It shows the last list while the host is away, so it doesn't
 * need the host to open.
 */
export const needsYouView: MainViewPlugin = {
  spec: {
    name: 'needs-you',
    label: 'Needs you',
    title:
      'Answer what waits on you: permission prompts, work to review and runs that failed',
    region: 'Needs you',
    className: 'view wide needs-you-view',
    needsHost: false,
    key: OPEN_KEY,
    keywords: [
      'inbox',
      'waiting',
      'permission',
      'allow',
      'deny',
      'review',
      'questions',
      'attention',
    ],
  },
  row(shell) {
    const button = el('button', {
      id: 'open-needs-you',
      className: 'rail-button',
      type: 'button',
    });
    setIcon(button, 'inbox', 'Needs you', keyLabel(OPEN_KEY, isMac()));
    button.setAttribute(
      'aria-keyshortcuts',
      isMac() ? 'Meta+Shift+U' : 'Control+Shift+U',
    );
    const badge = el('span', { className: 'rail-badge', hidden: true });
    badge.setAttribute('aria-hidden', 'true');
    button.append(badge);
    $('#open-home').after(button);
    followNeedsYouCount(shell.api, ({ count }) => {
      badge.hidden = count === 0;
      badge.textContent = count > 99 ? '99+' : String(count);
      if (count === 0) button.removeAttribute('aria-description');
      else button.setAttribute('aria-description', countWords(count));
    });
    return button;
  },
  mount(root, shell, links) {
    const view = createNeedsYouView({
      root,
      api: shell.api,
      projects: () => [...shell.projects, ...shell.archivedProjects],
      openRun: links.openRun,
      openRuns: () => shell.commands.run('view.runs'),
      showNotice: shell.showNotice,
      onError: (error) => shell.showError(error),
    });
    shell.api.onHostEvent((event) => {
      if (event.event === 'needsYou.changed') view.changed();
    });
    return view;
  },
};
