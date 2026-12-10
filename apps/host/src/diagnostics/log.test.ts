import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { captureConsole, DiagnosticsLog, KEEP_MS, LOGS_FOLDER } from './log.ts';

const TOKEN = 'kQ7vR2xP9mL4nT8wZ3yB6cF1hJ5dG0sA';
const PAGE_TEXT = 'Dear diary, today I wrote the plan.';

let folder: string;
let time: number;
const now = () => new Date(time);

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'ariadne-diagnostics-'));
  time = Date.parse('2026-12-10T10:00:00.000Z');
});
afterEach(() => rmSync(folder, { recursive: true, force: true }));

const logFiles = () =>
  readdirSync(join(folder, LOGS_FOLDER))
    .map((name) => readFileSync(join(folder, LOGS_FOLDER, name), 'utf8'))
    .join('');

const all = (log: DiagnosticsLog) => log.list({ limit: 200 }).entries;

describe('DiagnosticsLog', () => {
  it('keeps entries across a restart, newest first', () => {
    const log = new DiagnosticsLog({ folder, now });
    log.record({ level: 'info', source: 'app', message: 'started' });
    time += 1000;
    log.logCall(
      'warning',
      ['[backups] backup failed', new Error('EACCES')],
      'host',
    );

    const reopened = new DiagnosticsLog({ folder, now });
    const entries = all(reopened);
    expect(entries.map((e) => [e.source, e.message])).toEqual([
      ['backups', 'backup failed'],
      ['app', 'started'],
    ]);
    expect(entries[0]?.details?.['error.message']).toBe('EACCES');
  });

  it('never writes a token or page text to disk', () => {
    const log = new DiagnosticsLog({ folder, now });
    log.logCall(
      'error',
      [
        `[host] pages.update failed for Bearer ${TOKEN}`,
        { page: { content: PAGE_TEXT, title: 'Plans' }, token: TOKEN },
        new Error(`fetch https://cal.example.com/feed?key=${TOKEN} failed`),
      ],
      'host',
    );
    log.record({
      level: 'error',
      source: 'window',
      message: `typed apiKey=${TOKEN}`,
      details: { 'mail.body': PAGE_TEXT, mcpToken: TOKEN },
    });

    const written = logFiles();
    expect(written).not.toContain(TOKEN);
    expect(written).not.toContain('Dear diary');
    expect(written).toContain('[text, 35 chars]');
    expect(written).toContain('https://cal.example.com/feed?…');
    expect(JSON.stringify(all(log))).not.toContain(TOKEN);
  });

  it('pages through matching entries with a cursor', () => {
    const log = new DiagnosticsLog({ folder, now });
    for (let n = 1; n <= 5; n++) {
      time += 1000;
      log.record({
        level: n % 2 ? 'error' : 'info',
        source: 'app',
        message: `entry ${n}`,
      });
    }
    const first = log.list({ level: 'error', limit: 2 });
    expect(first.entries.map((e) => e.message)).toEqual(['entry 5', 'entry 3']);
    expect(first.more).toBe(true);
    const next = log.list({
      level: 'error',
      limit: 2,
      after: first.entries[1]?.id,
    });
    expect(next.entries.map((e) => e.message)).toEqual(['entry 1']);
    expect(next.more).toBe(false);
    expect(next.sources).toEqual(['app']);
  });

  it('starts a new file past its size and keeps one older file', () => {
    const log = new DiagnosticsLog({ folder, now, maxFileBytes: 600 });
    for (let n = 0; n < 20; n++)
      log.record({ level: 'info', source: 'app', message: `entry ${n}` });
    expect(readdirSync(join(folder, LOGS_FOLDER)).sort()).toEqual([
      'diagnostics.1.jsonl',
      'diagnostics.jsonl',
    ]);
    const reopened = all(new DiagnosticsLog({ folder, now }));
    expect(reopened[0]?.message).toBe('entry 19');
    expect(reopened.length).toBeLessThan(20);
  });

  it('forgets entries and files older than a week, and skips broken lines', () => {
    const log = new DiagnosticsLog({ folder, now });
    log.record({ level: 'info', source: 'app', message: 'old' });
    const file = join(folder, LOGS_FOLDER, 'diagnostics.jsonl');
    writeFileSync(file, `${readFileSync(file, 'utf8')}{"cut short\n`);
    time += KEEP_MS + 1000;
    log.record({ level: 'info', source: 'app', message: 'new' });
    expect(all(log).map((e) => e.message)).toEqual(['new']);

    const stale = new Date(time - KEEP_MS - 60_000);
    utimesSync(file, stale, stale);
    expect(all(new DiagnosticsLog({ folder, now }))).toEqual([]);
    expect(readdirSync(join(folder, LOGS_FOLDER))).toEqual([]);
  });

  it('drops week-old entries from disk while the host keeps running', () => {
    const log = new DiagnosticsLog({ folder, now });
    log.record({ level: 'info', source: 'app', message: 'old' });
    time += KEEP_MS + 1000;
    log.record({ level: 'info', source: 'app', message: 'new' });
    expect(logFiles()).not.toContain('old');
    expect(logFiles()).toContain('new');
  });

  it('keeps entries in memory while the disk fails, and writes them later', () => {
    const log = new DiagnosticsLog({ folder, now });
    const file = join(folder, LOGS_FOLDER, 'diagnostics.jsonl');
    mkdirSync(file);
    log.record({ level: 'error', source: 'app', message: 'while failing' });
    expect(all(log).map((e) => e.message)).toEqual([
      'Could not write the diagnostics log to disk; new entries are kept in memory until it works again.',
      'while failing',
    ]);
    rmSync(file, { recursive: true });
    time += 61_000;
    log.record({ level: 'error', source: 'app', message: 'back' });
    expect(logFiles()).toContain('while failing');
    expect(logFiles()).toContain('back');
  });

  it('lets one source add at most 60 entries a minute', () => {
    const log = new DiagnosticsLog({ now });
    for (let n = 0; n < 100; n++)
      log.record({ level: 'error', source: 'window', message: 'loop' });
    log.record({ level: 'error', source: 'app', message: 'other' });
    expect(all(log)).toHaveLength(61);
    time += 60_000;
    log.record({ level: 'error', source: 'window', message: 'later' });
    expect(all(log)[0]?.message).toBe('later');
  });

  it('counts slow entries apart, at most 20 a minute, and lists them by kind', () => {
    const log = new DiagnosticsLog({ folder, now });
    for (let n = 0; n < 30; n++)
      log.record({
        level: 'info',
        kind: 'slow',
        source: 'host',
        message: `pages.list took ${300 + n} ms`,
      });
    log.record({ level: 'error', source: 'host', message: 'still logged' });
    expect(all(log)).toHaveLength(21);

    const slow = log.list({ kind: 'slow', limit: 200 }).entries;
    expect(slow).toHaveLength(20);
    expect(slow.every((e) => e.kind === 'slow')).toBe(true);
    // Errors only leaves the slow entries out; a reload keeps their kind.
    expect(log.list({ level: 'error', limit: 200 }).entries).toHaveLength(1);
    const reopened = new DiagnosticsLog({ folder, now });
    expect(reopened.list({ kind: 'slow', limit: 200 }).entries).toHaveLength(
      20,
    );
  });
});

describe('captureConsole', () => {
  it('keeps console warnings and errors with their tag as the source', () => {
    const log = new DiagnosticsLog({ now });
    const target = { error: vi.fn(), warn: vi.fn(), log: vi.fn() };
    const restore = captureConsole(log, 'host', target);
    target.warn('[schedules] check failed', new Error('busy'));
    target.error('untagged problem');
    target.log('[host] listening');
    restore();
    target.warn('after restore');

    expect(all(log).map((e) => [e.level, e.source, e.message])).toEqual([
      ['info', 'host', 'listening'],
      ['error', 'host', 'untagged problem'],
      ['warning', 'schedules', 'check failed'],
    ]);
  });
});
