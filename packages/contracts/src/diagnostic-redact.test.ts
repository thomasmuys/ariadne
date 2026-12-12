import { describe, expect, it } from 'vitest';
import {
  describeLogCall,
  redactDetails,
  redactText,
  splitSourceTag,
} from './diagnostic-redact.ts';
import { matchesDiagnostic, type DiagnosticEntry } from './diagnostics.ts';
import { typicalMs } from '../../../test-fixtures/timing.ts';

const TOKEN = 'kQ7vR2xP9mL4nT8wZ3yB6cF1hJ5dG0sA';

describe('redactText', () => {
  it('replaces bearer tokens and named secrets with their size', () => {
    expect(redactText(`Authorization: Bearer ${TOKEN}`)).toBe(
      'Authorization: Bearer [secret]',
    );
    expect(redactText('login failed: password=hunter22 user=ann')).toBe(
      'login failed: password=[secret, 8 chars] user=ann',
    );
    expect(redactText('{"apiKey": "abc123"}')).toBe(
      '{"apiKey": [secret, 8 chars]}',
    );
  });

  it('keeps a link’s site and path, without query or secret parts', () => {
    expect(
      redactText(
        `fetch https://ann:pw@example.com/cal/${TOKEN}/basic.ics?key=1 failed`,
      ),
    ).toBe(
      'fetch https://example.com/cal/[secret, 32 chars]/basic.ics?… failed',
    );
  });

  it('hides e-mail addresses and random-looking runs, keeps ids and names', () => {
    const id = '3f2b8c1e-9a4d-4e6f-8b7a-1c2d3e4f5a6b';
    expect(redactText(`mail for ann.lee@example.org on run ${id}`)).toBe(
      `mail for [e-mail] on run ${id}`,
    );
    expect(redactText(`signed ${TOKEN}`)).toBe(`signed [secret, 32 chars]`);
    expect(redactText('kept workspace-2026-12-10T12-00-00.sqlite')).toBe(
      'kept workspace-2026-12-10T12-00-00.sqlite',
    );
  });

  it('leaves text it already redacted as it is', () => {
    const once = redactText(`token=${TOKEN} sent to https://a.example/x?k=1`);
    expect(once).toBe('token=[secret, 32 chars] sent to https://a.example/x?…');
    expect(redactText(once)).toBe(once);
  });

  it('cuts long text and stays quick on hostile input', () => {
    expect(redactText('x'.repeat(50), 10)).toBe(`${'x'.repeat(9)}…`);
    expect(
      typicalMs(() => {
        redactText(`${'a='.repeat(100_000)}${'https://a'.repeat(10_000)}`);
      }),
    ).toBeLessThan(500);
  });
});

describe('the gaps the review found', () => {
  it('keeps no text under camelCase or snake_case content names', () => {
    expect(
      describeLogCall([
        '[mail] failed',
        { pageContent: 'Dear Bob', mail_body: 'hi', pageTitle: 'Plans' },
      ]).details,
    ).toEqual({
      pageContent: '[text, 8 chars]',
      mail_body: '[text, 2 chars]',
      pageTitle: '[text, 5 chars]',
    });
  });

  it('hides the secret part of a private calendar link', () => {
    const hex = '0123456789abcdef0123456789abcdef';
    expect(
      redactText(
        `https://calendar.google.com/calendar/ical/x%40gmail.com/private-${hex}/basic.ics`,
      ),
    ).toBe(
      'https://calendar.google.com/calendar/ical/[e-mail]/[secret, 40 chars]/basic.ics',
    );
  });

  it('redacts secrets written in brackets, short names and known prefixes', () => {
    expect(redactText('password=[hunter2] key=abc12 sig: zz')).toBe(
      'password=[secret, 9 chars] key=[secret, 5 chars] sig: [secret, 2 chars]',
    );
    expect(redactText('monkey=banana keyboard: us')).toBe(
      'monkey=banana keyboard: us',
    );
    expect(redactText('used ghp_aaaaaaaaaaaaaaaaaaaaaaaa now')).toBe(
      'used [secret, 28 chars] now',
    );
  });

  it('redacts detail names that are addresses or tokens', () => {
    expect(
      describeLogCall(['x', { 'thomas@example.com': '1', [TOKEN]: '2' }])
        .details,
    ).toEqual({ '[e-mail]': '1', '[secret, 32 chars]': '[secret, 1 chars]' });
  });
});

describe('redactDetails', () => {
  it('keeps only the kind and size of secrets and personal text', () => {
    expect(
      redactDetails({
        'request.token': TOKEN,
        'page.content': 'Dear diary',
        'mail.subject': 'Hello',
        harness: 'codex',
      }),
    ).toEqual({
      'request.token': '[secret, 32 chars]',
      'page.content': '[text, 10 chars]',
      'mail.subject': '[text, 5 chars]',
      harness: 'codex',
    });
  });
});

describe('describeLogCall', () => {
  it('turns a tagged message and an error into message and details', () => {
    const error = Object.assign(new Error(`disk full for ${TOKEN}`), {
      code: 'ENOSPC',
    });
    const { message, details } = describeLogCall([
      '[backups] backup failed',
      error,
    ]);
    expect(message).toBe('[backups] backup failed');
    expect(details?.['error.name']).toBe('Error');
    expect(details?.['error.message']).toBe('disk full for [secret, 32 chars]');
    expect(details?.['error.code']).toBe('ENOSPC');
    expect(details?.['error.stack']).toContain('diagnostic-redact.test.ts');
  });

  it('flattens objects, joins numbers and never keeps page text or tokens', () => {
    const { message, details } = describeLogCall([
      '[mail] send failed',
      535,
      { run: 'r1', page: { title: 'Secret plans', content: 'Dear diary' } },
      { headers: { cookie: 'sid=abc' } },
    ]);
    expect(message).toBe('[mail] send failed 535');
    expect(details).toEqual({
      run: 'r1',
      'page.title': '[text, 12 chars]',
      'page.content': '[text, 10 chars]',
      'headers.cookie': '[secret, 7 chars]',
    });
  });

  it('says which error after a line that ends in a colon', () => {
    const { message, details } = describeLogCall([
      "Error occurred in handler for 'ariadne:rpc':",
      new Error('Not connected to the host'),
    ]);
    expect(message).toBe(
      "Error occurred in handler for 'ariadne:rpc': Not connected to the host",
    );
    expect(details?.['error.message']).toBe('Not connected to the host');
  });

  it('survives cycles and deep values', () => {
    const loop: Record<string, unknown> = { name: 'a' };
    loop['self'] = loop;
    loop['deep'] = { a: { b: { c: { d: 1 } } } };
    expect(describeLogCall(['x', loop]).details).toEqual({
      name: 'a',
      'deep.a.b': '[object]',
    });
  });
});

describe('splitSourceTag', () => {
  it('reads the tag a log line starts with', () => {
    expect(splitSourceTag('[backups] backup failed')).toEqual({
      tag: 'backups',
      rest: 'backup failed',
    });
    expect(splitSourceTag('no tag')).toEqual({
      tag: undefined,
      rest: 'no tag',
    });
  });
});

describe('matchesDiagnostic', () => {
  const entry: DiagnosticEntry = {
    id: '1',
    at: '2026-12-10T10:00:00.000Z',
    level: 'warning',
    source: 'backups',
    message: 'backup failed',
    details: { 'error.code': 'ENOSPC' },
  };

  it('filters by least level, source, time and text in any field', () => {
    expect(matchesDiagnostic(entry, { level: 'warning' })).toBe(true);
    expect(matchesDiagnostic(entry, { level: 'error' })).toBe(false);
    expect(matchesDiagnostic(entry, { source: 'runs' })).toBe(false);
    expect(matchesDiagnostic(entry, { search: 'enospc' })).toBe(true);
    expect(matchesDiagnostic(entry, { search: 'restore' })).toBe(false);
    expect(
      matchesDiagnostic(entry, { since: '2026-12-10T10:00:01.000Z' }),
    ).toBe(false);
  });
});
