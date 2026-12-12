import type { RunEvent } from '@ariadne/contracts';
import { randomUUID } from 'node:crypto';
import { CalendarStore } from '../../calendars/store.ts';
import { ConversationStore } from '../../conversations/store.ts';
import type { WorkspaceDb } from '../../db/index.ts';
import { NO_CALENDAR_LINK } from '../../db/calendars-schema.ts';
import { agentRunEvents, agentRuns } from '../../db/schema.ts';
import { MailStore } from '../../mail/store.ts';
import { SEEDED, type WorkspaceSizes } from '../sizes.ts';
import { wordAt } from './words.ts';

interface ActivityInput {
  db: WorkspaceDb;
  sizes: WorkspaceSizes;
  /** The folder runs worked in, and the project it belongs to. */
  folder: string;
  projectId: string | null;
  now: Date;
}

/** An event as stored, before the store gives it an id, run and time. */
type WithoutIds<E> = E extends unknown ? Omit<E, 'id' | 'runId' | 'at'> : never;
type NewEvent = WithoutIds<RunEvent>;

const MINUTE = 60_000;
/** Rows one insert statement takes, well under SQLite's variable limit. */
const INSERT_ROWS = 200;

/** A run's events: a prompt, then tool calls with results and text, then the result. */
function runEvents(count: number, run: number): NewEvent[] {
  const events: NewEvent[] = [
    { kind: 'user', text: `Work on the ${wordAt(run)} step` },
  ];
  for (let at = 1; events.length < count - 1; at++) {
    const toolUseId = `tool-${run}-${at}`;
    events.push(
      {
        kind: 'tool',
        toolUseId,
        name: 'Read',
        input: JSON.stringify({ file_path: `src/${wordAt(at)}/${at}.ts` }),
      },
      {
        kind: 'toolResult',
        toolUseId,
        text: `export const ${wordAt(at)} = ${at};`,
        isError: false,
      },
      { kind: 'text', text: `Read ${wordAt(at)}; on to the next file.` },
    );
  }
  events.length = Math.max(1, count - 1);
  events.push({ kind: 'result', text: 'Done.', isError: false, turns: 1 });
  return events;
}

function insertInChunks<T>(rows: readonly T[], insert: (rows: T[]) => void) {
  for (let at = 0; at < rows.length; at += INSERT_ROWS) {
    insert(rows.slice(at, at + INSERT_ROWS));
  }
}

/**
 * Finished runs, oldest first, so the long one is the newest. Written as
 * rows: the run store only makes runs that start an agent.
 */
function seedRuns({ db, sizes, folder, projectId, now }: ActivityInput): void {
  for (let run = 0; run < sizes.runs; run++) {
    const last = run === sizes.runs - 1;
    const id = randomUUID();
    const at = new Date(now.getTime() - (sizes.runs - run) * 30 * MINUTE);
    const ended = new Date(at.getTime() + 10 * MINUTE).toISOString();
    db.insert(agentRuns)
      .values({
        id,
        projectId,
        folder,
        title: last ? SEEDED.longRun : `Improve the ${wordAt(run)} code`,
        permissionMode: 'acceptEdits',
        status: 'done',
        createdAt: at.toISOString(),
        updatedAt: ended,
        endedAt: ended,
      })
      .run();
    const events = runEvents(last ? sizes.longRunEvents : sizes.runEvents, run);
    insertInChunks(events, (chunk) =>
      db
        .insert(agentRunEvents)
        .values(
          chunk.map((event) => ({
            runId: id,
            at: ended,
            kind: event.kind,
            data: JSON.stringify(event),
          })),
        )
        .run(),
    );
  }
}

function seedConversations({ db, sizes, now }: ActivityInput): void {
  const store = new ConversationStore(db, () => now);
  for (let at = 0; at < sizes.conversations; at++) {
    const id = randomUUID();
    store.create(id, `How should the ${wordAt(at)} work?`);
    for (let n = 0; n < sizes.conversationMessages; n++) {
      store.append(id, {
        role: n % 2 === 0 ? 'user' : 'assistant',
        text:
          n % 2 === 0
            ? `What about the ${wordAt(at + n)}?`
            : `The ${wordAt(at + n)} could follow the ${wordAt(at + n + 3)}, step by step.`,
        reads: [],
        memory: [],
        error: null,
        changes: [],
      });
    }
  }
}

/** An inbox of `mails` messages from an account that never syncs here. */
function seedMail({ db, sizes, now }: ActivityInput): void {
  const store = new MailStore(db);
  store.replaceAccount({
    host: 'mail.invalid',
    port: 993,
    user: 'benchmark@example.com',
    smtp: null,
    signIn: 'password',
  });
  store.applySync({
    uidValidity: '1',
    remove: [],
    seen: new Map(),
    touched: new Set(),
    syncedAt: now.toISOString(),
    add: Array.from({ length: sizes.mails }, (_, at) => ({
      uid: at + 1,
      from: {
        name: `Person ${at % 50}`,
        address: `person${at % 50}@example.com`,
      },
      subject: `About the ${wordAt(at)} (${at + 1})`,
      date: new Date(now.getTime() - at * 37 * MINUTE).toISOString(),
      seen: at % 4 !== 0,
      messageId: `<benchmark-${at}@example.com>`,
    })),
  });
}

/** A calendar without a link, with events over the month around now. */
function seedCalendar({ db, sizes, now }: ActivityInput): void {
  const store = new CalendarStore(db, () => now);
  const calendar = store.add(NO_CALENDAR_LINK);
  const first = now.getTime() - 15 * 24 * 60 * MINUTE;
  const step = (30 * 24 * 60 * MINUTE) / Math.max(1, sizes.calendarEvents);
  store.saveFetch(calendar.id, {
    name: 'Team',
    events: Array.from({ length: sizes.calendarEvents }, (_, at) => {
      const start = new Date(first + at * step);
      return {
        id: `benchmark-${at}`,
        title: `${wordAt(at)} review`,
        location: '',
        attendees: [`Person ${at % 9}`],
        declinedBy: [],
        description: `Agenda for the ${wordAt(at)} review.`,
        organizer: `Person ${at % 7}`,
        callUrl:
          at % 2 ? `https://meet.google.com/abc-defg-h${at % 10}j` : null,
        allDay: false,
        start: start.toISOString(),
        end: new Date(start.getTime() + 45 * MINUTE).toISOString(),
      };
    }),
  });
}

/** Runs, conversations, mail and a calendar, as a year of use leaves them. */
export function seedActivity(input: ActivityInput): void {
  seedRuns(input);
  seedConversations(input);
  seedMail(input);
  seedCalendar(input);
}
