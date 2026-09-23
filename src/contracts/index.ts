import type { AppearancePreferences } from './appearance.ts';
import type {
  NoteCommandInput,
  NoteReadResult,
  NoteWriteResult,
  NoteListEntry,
  NoteChange,
} from './note.ts';
// Public environment-neutral contracts. Export feature contracts when introduced.
/** Bootstrap metadata only. No content, paths, environment, or general IPC. */
export interface ShellInfo {
  readonly apiVersion: 1;
  readonly platform: 'desktop';
}

export interface DesktopBridge {
  getShellInfo(): Promise<ShellInfo>;
  getAppearance(): Promise<AppearancePreferences>;
  setAppearance(value: AppearancePreferences): Promise<void>;
  executeNote(command: NoteCommandInput): Promise<NoteWriteResult>;
  readNote(itemId: string): Promise<NoteReadResult>;
  listNotes(): Promise<readonly NoteListEntry[]>;
  noteChanges(after: number): Promise<readonly NoteChange[]>;
  onNoteChange(listener: (change: NoteChange) => void): () => void;
}

export const shellInfoChannel = 'ariadne:shell-info:v1';

export function isShellInfo(value: unknown): value is ShellInfo {
  return (
    typeof value === 'object' &&
    value !== null &&
    Object.keys(value).length === 2 &&
    'apiVersion' in value &&
    value.apiVersion === 1 &&
    'platform' in value &&
    value.platform === 'desktop'
  );
}
export {
  defaultAppearance,
  isAppearancePreferences,
  appearanceReadChannel,
  appearanceWriteChannel,
} from './appearance.ts';
export type { AppearancePreferences } from './appearance.ts';
export {
  noteCommandChannel,
  noteReadChannel,
  noteListChannel,
  noteNotificationsChannel,
  noteChangedChannel,
  isNoteRead,
  isNoteWrite,
  isNoteChange,
  isNoteListEntry,
} from './note.ts';
export type {
  NoteCommandInput,
  NoteReadResult,
  NoteWriteResult,
  NoteView,
  NoteListEntry,
  NoteChange,
  EditorDocument,
} from './note.ts';
