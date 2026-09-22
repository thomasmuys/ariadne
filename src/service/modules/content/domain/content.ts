import { parseItemId, type ItemId } from './identity.ts';
import {
  parseEditorDocument,
  UnsupportedEditorNode,
  type EditorDocument,
} from './editor-document.ts';

export interface Payloads {
  readonly note: { readonly editor: EditorDocument };
  readonly project: { readonly description: string };
  readonly game: { readonly description: string };
  readonly task: {
    readonly description: string;
    readonly status: 'open' | 'done';
  };
  readonly media: {
    readonly description: string;
    readonly mediaKind: 'image' | 'audio' | 'video' | 'other';
  };
  readonly source: { readonly url: string };
  readonly collection: { readonly description: string };
}
export type ContentType = keyof Payloads;
export interface CommonContent {
  readonly id: ItemId;
  readonly title: string;
  /** UTC ISO-8601 with milliseconds. */
  readonly createdAt: string;
  readonly updatedAt: string;
}
export type ContentItem =
  | {
      [K in Exclude<ContentType, 'note'>]: CommonContent & {
        readonly type: K;
        readonly payloadVersion: 1;
        readonly payload: Payloads[K];
      };
    }[Exclude<ContentType, 'note'>]
  | (CommonContent & {
      readonly type: 'note';
      readonly payloadVersion: 2;
      readonly payload: Payloads['note'];
    });
/** Exact persisted envelope. Decoding never rewrites this value. */
export interface ContentRecord {
  readonly id: string;
  readonly title: string;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly type: string;
  readonly payloadVersion: number;
  readonly payloadJson: string;
}
export type ContentRead =
  | { readonly status: 'ready'; readonly item: ContentItem }
  | {
      readonly status: 'unsupported';
      readonly record: ContentRecord;
      readonly reason: string;
    }
  | {
      readonly status: 'invalid';
      readonly record: ContentRecord;
      readonly reason: string;
    };

function isType(value: string): value is ContentType {
  return [
    'note',
    'project',
    'game',
    'task',
    'media',
    'source',
    'collection',
  ].includes(value);
}
function fields(
  value: unknown,
  keys: readonly string[],
): asserts value is Record<string, unknown> {
  if (
    typeof value !== 'object' ||
    value === null ||
    Array.isArray(value) ||
    Object.keys(value).length !== keys.length ||
    keys.some((key) => !Object.hasOwn(value, key))
  )
    throw new Error('Invalid content payload fields');
}
function text(value: unknown): asserts value is string {
  if (typeof value !== 'string') throw new Error('Invalid content text field');
}
function timestamp(value: string): void {
  if (
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value) ||
    !Number.isFinite(Date.parse(value)) ||
    new Date(value).toISOString() !== value
  )
    throw new Error('Invalid content timestamp');
}
function sourceUrl(value: unknown): asserts value is string {
  text(value);
  if (value.trim() !== value || /\s/.test(value) || !/^https?:\/\//.test(value))
    throw new Error('Source URL must be an absolute HTTP(S) URL');
  const url = new URL(value);
  if (!url.hostname || url.username || url.password)
    throw new Error('Source URL must have a host and no credentials');
}
function decodePayload(
  common: CommonContent,
  type: Exclude<ContentType, 'note'>,
  value: unknown,
): ContentItem {
  const base = { ...common, payloadVersion: 1 as const };
  switch (type) {
    case 'source':
      fields(value, ['url']);
      sourceUrl(value.url);
      return { ...base, type, payload: { url: value.url } };
    case 'task':
      fields(value, ['description', 'status']);
      text(value.description);
      if (value.status !== 'open' && value.status !== 'done')
        throw new Error('Invalid task status');
      return {
        ...base,
        type,
        payload: { description: value.description, status: value.status },
      };
    case 'media':
      fields(value, ['description', 'mediaKind']);
      text(value.description);
      if (
        value.mediaKind !== 'image' &&
        value.mediaKind !== 'audio' &&
        value.mediaKind !== 'video' &&
        value.mediaKind !== 'other'
      )
        throw new Error('Invalid media kind');
      return {
        ...base,
        type,
        payload: { description: value.description, mediaKind: value.mediaKind },
      };
    case 'project':
    case 'game':
    case 'collection':
      fields(value, ['description']);
      text(value.description);
      return { ...base, type, payload: { description: value.description } };
  }
}
export function decodeContentRecord(record: ContentRecord): ContentRead {
  if (
    !isType(record.type) ||
    record.payloadVersion !== (record.type === 'note' ? 2 : 1)
  )
    return {
      status: 'unsupported',
      record,
      reason: 'This content format requires a compatible application version',
    };
  try {
    const id = parseItemId(record.id);
    text(record.title);
    timestamp(record.createdAt);
    timestamp(record.updatedAt);
    if (record.updatedAt < record.createdAt)
      throw new Error('Content update precedes creation');
    const value: unknown = JSON.parse(record.payloadJson);
    const common = {
      id,
      title: record.title,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
    };
    if (record.type === 'note') {
      fields(value, ['editor']);
      return {
        status: 'ready',
        item: {
          ...common,
          type: 'note',
          payloadVersion: 2,
          payload: { editor: parseEditorDocument(value.editor) },
        },
      };
    }
    return {
      status: 'ready',
      item: decodePayload(common, record.type, value),
    };
  } catch (error) {
    return {
      status:
        error instanceof UnsupportedEditorNode ? 'unsupported' : 'invalid',
      record,
      reason: error instanceof Error ? error.message : 'Invalid content record',
    };
  }
}
/** Validate before persistence; this is a codec, not an authorized write operation. */
export function encodeContentItem(item: ContentItem): ContentRecord {
  const record: ContentRecord = {
    id: item.id,
    title: item.title,
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
    type: item.type,
    payloadVersion: item.payloadVersion,
    payloadJson: JSON.stringify(item.payload),
  };
  const decoded = decodeContentRecord(record);
  if (decoded.status !== 'ready') throw new Error(decoded.reason);
  return record;
}
