import { readFileSync, writeFileSync, renameSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import {
  defaultAppearance,
  isAppearancePreferences,
} from '../contracts/index.ts';
import type { AppearancePreferences } from '../contracts/index.ts';

/** Presentation preferences only; fixed profile path, never user content or cache. */
export class AppearanceStore {
  private readonly path: string;
  constructor(root: string) {
    this.path = join(root, 'appearance.json');
  }
  read(): AppearancePreferences {
    let source: string | undefined;
    try {
      source = readFileSync(this.path, 'utf8');
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT')
        return defaultAppearance;
    }
    if (source === undefined)
      throw new Error('Appearance preferences could not be read');
    let value: unknown;
    try {
      value = JSON.parse(source);
    } catch {
      throw new Error('Appearance preferences are unreadable');
    }
    if (!isAppearancePreferences(value))
      throw new Error('Appearance preferences are unsupported');
    return value;
  }
  write(value: AppearancePreferences): void {
    if (!isAppearancePreferences(value))
      throw new Error('Invalid appearance preferences');
    const temporary = `${this.path}.${randomUUID()}.tmp`;
    try {
      let previous: string | undefined;
      try {
        previous = readFileSync(this.path, 'utf8');
      } catch (error) {
        if (!(
          error instanceof Error &&
          'code' in error &&
          error.code === 'ENOENT'
        ))
          throw error;
      }
      if (previous !== undefined) {
        let supported = false;
        try {
          supported = isAppearancePreferences(JSON.parse(previous));
        } catch {
          /* Preserve invalid original below. */
        }
        if (!supported)
          writeFileSync(`${this.path}.${randomUUID()}.recovery`, previous, {
            flag: 'wx',
            mode: 0o600,
          });
      }
      writeFileSync(temporary, JSON.stringify(value) + '\n', {
        flag: 'wx',
        mode: 0o600,
      });
      renameSync(temporary, this.path);
    } catch {
      try {
        unlinkSync(temporary);
      } catch {
        /* The original remains authoritative. */
      }
      throw new Error('Appearance preferences could not be saved');
    }
  }
}
