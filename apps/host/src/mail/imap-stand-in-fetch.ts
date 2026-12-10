/*
 * The IMAP stand-in's FETCH answers: flags, dates, header fields, sources,
 * and a message's BODYSTRUCTURE and parts by section, as RFC 3501 numbers
 * them. Its MIME reading takes well-formed test mail only; never feed it
 * anything but messages a test wrote.
 */

/** A message the stand-in holds. */
export interface Stored {
  uid: number;
  raw: Buffer;
  seen: boolean;
  internalDate: Date;
  /** Answer `BODYSTRUCTURE NIL`, as a server with nothing to say does. */
  noStructure?: boolean | undefined;
}

const MONTHS = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ');

function imapDate(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${pad(date.getUTCDate())}-${MONTHS[date.getUTCMonth()] ?? 'Jan'}-${date.getUTCFullYear()} ${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}:${pad(date.getUTCSeconds())} +0000`;
}

/** Header lines whose names are in `fields`, folded lines kept. */
function headerFields(raw: Buffer, fields: Set<string>): Buffer {
  const text = raw.toString('utf8');
  const end = text.indexOf('\r\n\r\n');
  const lines = (end === -1 ? text : text.slice(0, end)).split('\r\n');
  const out: string[] = [];
  let keep = false;
  for (const line of lines) {
    if (line.startsWith(' ') || line.startsWith('\t')) {
      if (keep) out.push(line);
      continue;
    }
    keep = fields.has(line.slice(0, line.indexOf(':')).trim().toLowerCase());
    if (keep) out.push(line);
  }
  return Buffer.from(`${out.join('\r\n')}\r\n\r\n`);
}

/** One MIME entity: where its body lies in the message, and its parts. */
interface Entity {
  type: string;
  params: Map<string, string>;
  encoding: string | undefined;
  id: string | undefined;
  disposition: { value: string; params: Map<string, string> } | undefined;
  bodyStart: number;
  end: number;
  /** A multipart's parts. */
  children: Entity[];
  /** A message/rfc822's own message. */
  message: Entity | undefined;
}

/** Deepest nesting the stand-in reads. */
const MAX_DEPTH = 16;

/** A header value and its `;`-separated parameters, quotes taken off. */
function headerValue(text: string): {
  value: string;
  params: Map<string, string>;
} {
  const pieces: string[] = [];
  let piece = '';
  let quoted = false;
  for (const char of text) {
    if (char === '"') quoted = !quoted;
    if (char === ';' && !quoted) {
      pieces.push(piece);
      piece = '';
    } else piece += char;
  }
  pieces.push(piece);
  const [value = '', ...rest] = pieces;
  const params = new Map<string, string>();
  for (const param of rest) {
    const at = param.indexOf('=');
    if (at === -1) continue;
    const raw = param.slice(at + 1).trim();
    params.set(
      param.slice(0, at).trim().toLowerCase(),
      raw.startsWith('"') ? raw.slice(1, -1) : raw,
    );
  }
  return { value: value.trim().toLowerCase(), params };
}

/** The entity from `start` to `end`: headers, then a blank line, then body. */
function entityAt(raw: Buffer, start: number, end: number, depth = 0): Entity {
  const blank = raw.subarray(start, end).indexOf('\r\n\r\n');
  const headerEnd = raw.subarray(start, end).subarray(0, 2).equals(CRLF)
    ? start
    : blank === -1
      ? end
      : start + blank + 2;
  const headers = new Map<string, string>();
  for (const line of raw
    .toString('utf8', start, headerEnd)
    .replace(/\r\n(?=[ \t])/g, '')
    .split('\r\n')) {
    const colon = line.indexOf(':');
    if (colon > 0)
      headers.set(
        line.slice(0, colon).trim().toLowerCase(),
        line.slice(colon + 1),
      );
  }
  const contentType = headerValue(headers.get('content-type') ?? 'text/plain');
  const disposition = headers.get('content-disposition');
  const entity: Entity = {
    type: contentType.value,
    params: contentType.params,
    encoding: headers.get('content-transfer-encoding')?.trim().toLowerCase(),
    id: headers.get('content-id')?.trim(),
    disposition:
      disposition === undefined ? undefined : headerValue(disposition),
    bodyStart: Math.min(headerEnd + 2, end),
    end,
    children: [],
    message: undefined,
  };
  if (depth >= MAX_DEPTH) return entity;
  const boundary = contentType.params.get('boundary');
  if (entity.type.startsWith('multipart/') && boundary)
    entity.children = partsOf(raw, entity, boundary, depth);
  if (entity.type === 'message/rfc822')
    entity.message = entityAt(raw, entity.bodyStart, end, depth + 1);
  return entity;
}

const CRLF = Buffer.from('\r\n');

/** A multipart's parts, between its `--boundary` lines. */
function partsOf(
  raw: Buffer,
  { bodyStart, end }: Entity,
  boundary: string,
  depth: number,
): Entity[] {
  const delimiter = Buffer.from(`\r\n--${boundary}`);
  const parts: Entity[] = [];
  // From the blank line's CRLF, so a delimiter that opens the body counts.
  let cursor = bodyStart - 2;
  let partStart: number | undefined;
  for (;;) {
    const at = raw.indexOf(delimiter, cursor);
    if (at === -1 || at >= end) break;
    if (partStart !== undefined && partStart <= at)
      parts.push(entityAt(raw, partStart, at, depth + 1));
    const after = at + delimiter.length;
    if (raw.toString('latin1', after, after + 2) === '--') break;
    const lineEnd = raw.indexOf(CRLF, after);
    if (lineEnd === -1 || lineEnd >= end) break;
    partStart = lineEnd + 2;
    cursor = lineEnd;
  }
  return parts;
}

/** An IMAP string: quoted, or a literal when it holds more than ASCII. */
function imapString(value: string | undefined): string {
  if (value === undefined) return 'NIL';
  if (/^[\x20-\x7e]*$/.test(value))
    return `"${value.replace(/["\\]/g, '\\$&')}"`;
  return `{${Buffer.byteLength(value)}}\r\n${value}`;
}

function paramList(params: Map<string, string>): string {
  if (params.size === 0) return 'NIL';
  return `(${[...params]
    .map(([key, value]) => `${imapString(key)} ${imapString(value)}`)
    .join(' ')})`;
}

function lineCount(raw: Buffer, { bodyStart, end }: Entity): number {
  return raw.toString('latin1', bodyStart, end).split('\r\n').length;
}

const NO_ENVELOPE = `(${Array.from({ length: 10 }, () => 'NIL').join(' ')})`;

function structureOf(raw: Buffer, entity: Entity): string {
  const [type = 'text', subtype = 'plain'] = entity.type.split('/');
  const disposition = entity.disposition
    ? `(${imapString(entity.disposition.value)} ${paramList(entity.disposition.params)})`
    : 'NIL';
  if (type === 'multipart')
    return `(${entity.children.map((child) => structureOf(raw, child)).join('')} ${imapString(subtype)} ${paramList(entity.params)} ${disposition} NIL NIL)`;
  const fields = [
    imapString(type),
    imapString(subtype),
    paramList(entity.params),
    imapString(entity.id),
    'NIL',
    imapString(entity.encoding ?? '7bit'),
    String(entity.end - entity.bodyStart),
  ];
  if (entity.message)
    fields.push(
      NO_ENVELOPE,
      structureOf(raw, entity.message),
      String(lineCount(raw, entity)),
    );
  if (type === 'text') fields.push(String(lineCount(raw, entity)));
  fields.push('NIL', disposition, 'NIL', 'NIL');
  return `(${fields.join(' ')})`;
}

/** The message's BODYSTRUCTURE, as a FETCH answer gives it. */
function bodyStructure(raw: Buffer): string {
  return structureOf(raw, entityAt(raw, 0, raw.length));
}

/**
 * The entity a section such as `2` or `1.3` names under `message`: the
 * parts of a multipart by place, a single part's body as `1`, and the
 * parts of an attached message under its own section.
 */
function located(message: Entity, places: number[]): Entity | undefined {
  const [place, ...rest] = places;
  if (place === undefined) return undefined;
  const found =
    message.children.length > 0
      ? message.children[place - 1]
      : place === 1
        ? message
        : undefined;
  if (!found || rest.length === 0) return found;
  if (found.children.length > 0) return located(found, rest);
  return found.message && located(found.message, rest);
}

/** A part's body as the server keeps it, encoding and all. */
function sectionBody(raw: Buffer, section: string): Buffer | undefined {
  const found = located(
    entityAt(raw, 0, raw.length),
    section.split('.').map(Number),
  );
  return found && raw.subarray(found.bodyStart, found.end);
}

/** A part asked by its section, whole or from `start` for `length` bytes. */
const SECTION = /BODY\.PEEK\[(\d+(?:\.\d+)*)\](?:<(\d+)\.(\d+)>)?/g;

/** The header fields a query asks for, with its `BODY[HEADER.FIELDS]` key. */
function fieldsAnswer(raw: Buffer, query: string): (string | Buffer)[] {
  const fields = /HEADER\.FIELDS \(([^)]*)\)/.exec(query)?.[1];
  if (!fields) return [];
  const names = new Set(fields.toLowerCase().split(' ').filter(Boolean));
  const block = headerFields(raw, names);
  return [` BODY[HEADER.FIELDS (${fields})] {${block.length}}\r\n`, block];
}

/** Every part the query asks by section, whole or a stretch of it. */
function sectionAnswers(raw: Buffer, query: string): (string | Buffer)[] {
  return [...query.matchAll(SECTION)].flatMap(
    ([, section = '', start, length]) => {
      const body = sectionBody(raw, section) ?? Buffer.alloc(0);
      const from = Number(start ?? 0);
      const slice = body.subarray(from, from + Number(length ?? body.length));
      const origin = start === undefined ? '' : `<${from}>`;
      return [` BODY[${section}]${origin} {${slice.length}}\r\n`, slice];
    },
  );
}

/** The whole source, or the stretch `BODY.PEEK[]<start.length>` asks. */
function sourceAnswer(raw: Buffer, query: string): (string | Buffer)[] {
  const range = /BODY\.PEEK\[\]<(\d+)\.(\d+)>/.exec(query);
  if (!range && !query.includes('BODY.PEEK[]')) return [];
  const start = Number(range?.[1] ?? 0);
  const length = Number(range?.[2] ?? raw.length);
  const slice = raw.subarray(start, start + length);
  return [` BODY[]${range ? `<${start}>` : ''} {${slice.length}}\r\n`, slice];
}

/** One message's FETCH answer, with the items `query` asks for. */
export function fetchParts(
  message: Stored,
  seq: number,
  query: string,
): (string | Buffer)[] {
  const parts: (string | Buffer)[] = [`* ${seq} FETCH (UID ${message.uid}`];
  if (query.includes('FLAGS'))
    parts.push(` FLAGS (${message.seen ? '\\Seen' : ''})`);
  if (query.includes('INTERNALDATE'))
    parts.push(` INTERNALDATE "${imapDate(message.internalDate)}"`);
  if (query.includes('BODYSTRUCTURE'))
    parts.push(
      ` BODYSTRUCTURE ${message.noStructure ? 'NIL' : bodyStructure(message.raw)}`,
    );
  parts.push(
    ...fieldsAnswer(message.raw, query),
    ...sectionAnswers(message.raw, query),
    ...sourceAnswer(message.raw, query),
    ')\r\n',
  );
  return parts;
}
