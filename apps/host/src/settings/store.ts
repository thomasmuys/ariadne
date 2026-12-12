import {
  DisplaySettings,
  type GeneralSettings,
  type SettingChange,
} from '@ariadne/contracts';
import { readFileSync, writeFileSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import type { CalendarTools } from '../calendars/mcp.ts';
import { RpcError } from '../rpc.ts';

const defaults: DisplaySettings = {
  theme: 'system',
  accent: 'monochrome',
  contrast: 'standard',
  textSize: 'standard',
  pageFont: 'sans',
};

export class Settings {
  readonly #file: string | undefined;
  readonly #alerts: Pick<CalendarTools, 'alertSetting' | 'setAlertSetting'>;
  readonly #publish: (display: DisplaySettings) => void;
  #saved: Partial<DisplaySettings> = {};

  constructor(
    folder: string | undefined,
    alerts: Pick<CalendarTools, 'alertSetting' | 'setAlertSetting'>,
    publish: (display: DisplaySettings) => void,
  ) {
    this.#alerts = alerts;
    this.#publish = publish;
    if (folder) {
      this.#file = join(folder, 'appearance.json');
      try {
        const raw = readFileSync(this.#file, 'utf8');
        this.#saved = DisplaySettings.partial().parse(
          JSON.parse(raw),
        ) as Partial<DisplaySettings>;
      } catch (error) {
        if (!(
          error instanceof Error &&
          'code' in error &&
          error.code === 'ENOENT'
        ))
          console.warn('[settings] Could not load appearance', error);
      }
    }
  }

  get(initial?: DisplaySettings): GeneralSettings {
    // Import an older desktop's theme.json once, preserving any earlier MCP edits.
    if (initial && !DisplaySettings.safeParse(this.#saved).success)
      this.#save({ ...initial, ...this.#saved });
    return {
      ...defaults,
      ...this.#saved,
      meetingAlert: this.#alerts.alertSetting().minutes,
    };
  }

  change({ setting, value }: SettingChange): GeneralSettings {
    if (JSON.stringify(this.get()[setting]) === JSON.stringify(value))
      return this.get();
    if (setting === 'meetingAlert')
      this.#alerts.setAlertSetting({ minutes: value });
    else {
      this.#save({ ...this.#saved, [setting]: value });
      this.#publish({ ...defaults, ...this.#saved });
    }
    return this.get();
  }

  #save(next: Partial<DisplaySettings>) {
    if (this.#file) {
      try {
        const temp = this.#file + '.tmp';
        writeFileSync(temp, JSON.stringify(next));
        renameSync(temp, this.#file);
      } catch {
        throw new RpcError(
          'bad_request',
          'Could not save appearance. Check the workspace folder and free disk space.',
        );
      }
    }
    this.#saved = next;
  }
}
