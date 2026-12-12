import type { PauseState } from '../notices/pause-rules.ts';
import { buildLabel } from '../update-state.ts';
import { clockTime, when, type TimeFormat } from '../day-time.ts';

/**
 * What the tray shows (#1043), worked out apart from Electron so it can be
 * tested: the icon's state, its tooltip and the status part of its menu.
 */

/** A run that waits on the user. */
export interface WaitingRun {
  id: string;
  title: string;
}

/** An update the user can start, or one on its way. */
export interface TrayUpdate {
  status: 'available' | 'ready' | 'downloading' | 'installing';
  version: string;
}

/** Everything the tray follows, as it stands. */
export interface TrayInputs {
  /** Whether the background service answers, starts or restarts. */
  host: 'connected' | 'starting' | 'restarting';
  /** Runs waiting on the user, newest first. */
  waiting: readonly WaitingRun[];
  /** Runs at work that need nothing. */
  working: number;
  /** The next task reminder, as an ISO time; null when none is set. */
  nextReminder: string | null;
  update: TrayUpdate | null;
  pause: PauseState;
  now: Date;
}

/** `normal`, a red dot (something needs the user), or grey (restarting). */
export type TrayIcon = 'normal' | 'attention' | 'away';

/** A menu line that opens something. */
interface TrayLine {
  label: string;
  /** The run it opens. */
  runId: string;
}

export interface TrayStatus {
  icon: TrayIcon;
  /** One line, at most `MAX_TOOLTIP_CHARS`. */
  tooltip: string;
  /** "<run> needs you" lines, and "N more need you" opening the next. */
  needs: TrayLine[];
  /** "2 agent runs working · next reminder 14:30", or a restart note. */
  activity: string | null;
  /** The update line: enabled to start it, or what it is doing. */
  update: { label: string; enabled: boolean } | null;
  /** "Notifications paused until 14:30", while paused. */
  paused: string | null;
}

/** Runs named in the menu; more are one line. */
const NAMED_RUNS = 3;
/** A run's title in the menu; the menu stays narrow. */
const MAX_TITLE_CHARS = 40;
/** Windows cuts a tray tooltip at 127 characters. */
export const MAX_TOOLTIP_CHARS = 127;

/** The tray's state, tooltip and status lines for `inputs`. */
export function trayStatus(
  inputs: TrayInputs,
  time: TimeFormat = clockTime,
): TrayStatus {
  const { waiting, update } = inputs;
  const away = inputs.host !== 'connected';
  const needs: TrayLine[] = away
    ? []
    : waiting.slice(0, NAMED_RUNS).map((run) => ({
        label: `${shorten(run.title)} needs you`,
        runId: run.id,
      }));
  const rest = waiting[NAMED_RUNS];
  if (!away && rest)
    needs.push({
      label: `${waiting.length - NAMED_RUNS} more need you`,
      runId: rest.id,
    });
  const activity =
    inputs.host === 'starting'
      ? 'Starting the background service…'
      : inputs.host === 'restarting'
        ? 'Restarting the background service…'
        : activityLine(inputs, time);
  const updateLine = update && updateItem(update);
  const paused = pausedLine(inputs, time);
  const offered = update?.status === 'available' || update?.status === 'ready';
  return {
    icon: away
      ? 'away'
      : waiting.length > 0 || offered
        ? 'attention'
        : 'normal',
    tooltip: tooltip(inputs, { activity, update: updateLine, paused }),
    needs,
    activity,
    update: updateLine,
    paused,
  };
}

function pausedLine(inputs: TrayInputs, time: TimeFormat): string | null {
  const { pause } = inputs;
  if (!pause.paused) return null;
  return pause.until === null
    ? 'Notifications paused'
    : `Notifications paused until ${when(new Date(pause.until), inputs.now, time)}`;
}

function activityLine(inputs: TrayInputs, time: TimeFormat): string | null {
  const parts: string[] = [];
  if (inputs.working > 0)
    parts.push(
      inputs.working === 1
        ? '1 agent run working'
        : `${inputs.working} agent runs working`,
    );
  if (inputs.nextReminder) {
    const at = when(new Date(inputs.nextReminder), inputs.now, time);
    parts.push(parts.length ? `next reminder ${at}` : `Next reminder ${at}`);
  }
  return parts.length ? parts.join(' · ') : null;
}

function updateItem(update: TrayUpdate): { label: string; enabled: boolean } {
  const build = buildLabel(update.version);
  switch (update.status) {
    case 'available':
    case 'ready':
      return { label: `Restart to update to ${build}`, enabled: true };
    case 'downloading':
      return { label: `Downloading ${build}…`, enabled: false };
    case 'installing':
      return { label: `Installing ${build}…`, enabled: false };
  }
}

function tooltip(
  inputs: TrayInputs,
  lines: Pick<TrayStatus, 'activity' | 'update' | 'paused'>,
): string {
  const parts = ['Ariadne'];
  const { waiting } = inputs;
  const away = inputs.host !== 'connected';
  if (!away && waiting.length === 1 && waiting[0])
    parts.push(`${shorten(waiting[0].title)} needs you`);
  else if (!away && waiting.length > 1)
    parts.push(`${waiting.length} agent runs need you`);
  if (lines.activity) parts.push(lines.activity);
  if (lines.update?.enabled) parts.push('update ready');
  if (lines.paused) parts.push(lines.paused);
  const text = parts.join(' · ');
  return text.length > MAX_TOOLTIP_CHARS
    ? `${text.slice(0, MAX_TOOLTIP_CHARS - 1)}…`
    : text;
}

function shorten(title: string): string {
  const flat = title.replace(/\s+/g, ' ').trim() || 'An agent run';
  return flat.length > MAX_TITLE_CHARS
    ? `${flat.slice(0, MAX_TITLE_CHARS - 1)}…`
    : flat;
}
