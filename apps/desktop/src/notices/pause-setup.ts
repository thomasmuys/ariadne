import { app } from 'electron';
import { join } from 'node:path';
import type { AppWindows } from '../app-windows.ts';
import {
  GET_NOTICE_PAUSE_CHANNEL,
  NOTICE_PAUSE_CHANNEL,
  SET_NOTICE_PAUSE_CHANNEL,
} from './channels.ts';
import { NoticePause } from './pause.ts';
import {
  PAUSE_CHOICES,
  type PauseChoice,
  type PauseState,
} from './pause-rules.ts';

/** Pause notifications, shared by the notices, the tray and every window. */
export interface NoticePauseSetup {
  readonly state: PauseState;
  readonly paused: boolean;
  pause(choice: PauseChoice): void;
  resume(): void;
  /** Hears each change; `ended` when a pause ran out or was lifted. */
  onChange(listener: (state: PauseState, ended: boolean) => void): void;
}

/**
 * Keeps Pause notifications (#1043) for the main process: Settings and
 * Ctrl+K change it through IPC, the tray's menu directly, and each change
 * reaches every window and every listener here.
 */
export function setUpNoticePause(windows: AppWindows): NoticePauseSetup {
  const listeners = new Set<(state: PauseState, ended: boolean) => void>();
  const pause = new NoticePause({
    file: join(app.getPath('userData'), 'notification-pause.json'),
    onChange: (state, ended) => {
      windows.send(NOTICE_PAUSE_CHANNEL, state);
      for (const listener of listeners) listener(state, ended);
    },
  });
  app.on('will-quit', () => pause.close());

  windows.handle(GET_NOTICE_PAUSE_CHANNEL, () => pause.state);
  windows.handle(SET_NOTICE_PAUSE_CHANNEL, (_event, choice) => {
    if (choice === 'resume') pause.resume();
    else if (PAUSE_CHOICES.includes(choice as PauseChoice))
      pause.pause(choice as PauseChoice);
    else throw new Error('Not a pause');
  });

  return {
    get state() {
      return pause.state;
    },
    get paused() {
      return pause.paused;
    },
    pause: (choice) => pause.pause(choice),
    resume: () => pause.resume(),
    onChange: (listener) => listeners.add(listener),
  };
}
