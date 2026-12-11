import {
  MAX_MAIL_TRIAGE,
  type AiChoice,
  type MailTriageResult,
} from '@ariadne/contracts';
import type { AiService } from '../ai/ai.ts';
import type { WorkspaceDb } from '../db/index.ts';
import type { Memory } from '../memory.ts';
import { RpcError } from '../rpc.ts';
import type { MeaningSearch } from '../semantic.ts';
import {
  cleanDraft,
  draftCompletion,
  parseTriage,
  triageCompletion,
  type MailForModel,
} from './assist.ts';
import type { Mail, OpenedMessage } from './mail.ts';
import { MailStore } from './store.ts';

/** Workspace passages a draft gets beside the message. */
const DRAFT_NOTES = 3;

export interface MailAssistantOptions {
  db: WorkspaceDb;
  mail: Pick<Mail, 'open' | 'status'>;
  ai: Pick<AiService, 'complete'>;
  semantic?: Pick<MeaningSearch, 'search'> | undefined;
  memory?: Pick<Memory, 'prompt'> | undefined;
  /** Tells clients the inbox changed. */
  changed: () => void;
}

/**
 * The AI's part in mail: it labels unread messages and writes reply
 * drafts. It never sends anything; sending is `Mail.send`, which only the
 * user's press calls.
 */
export class MailAssistant {
  readonly #store: MailStore;
  readonly #options: MailAssistantOptions;
  #triage: Promise<MailTriageResult> | undefined;
  readonly #drafting = new Set<number>();
  readonly #abort = new AbortController();

  constructor(options: MailAssistantOptions) {
    this.#store = new MailStore(options.db);
    this.#options = options;
  }

  /**
   * Labels the newest unread messages without a label, one at a time, and
   * tells clients after each. A second press while one runs joins it.
   */
  triage(ai: AiChoice): Promise<MailTriageResult> {
    this.#triage ??= this.#triageAll(ai).finally(() => {
      this.#triage = undefined;
    });
    return this.#triage;
  }

  /** Has the model write a reply to message `id`, and keeps it as the draft. */
  async writeDraft(id: number, ai: AiChoice): Promise<{ draft: string }> {
    if (this.#drafting.has(id))
      throw new RpcError('bad_request', 'A draft is already being written.');
    this.#drafting.add(id);
    const sent = () => {
      const row = this.#store.find(id);
      return `${row?.repliedAt ?? ''} ${row?.forwardedAt ?? ''}`;
    };
    const before = sent();
    try {
      const opened = await this.#options.mail.open(id);
      const message = forModel(opened);
      const notes = await this.#notes(message);
      const answer = await this.#options.ai.complete(ai, {
        ...draftCompletion({
          message,
          me: this.#options.mail.status().account?.user ?? '',
          notes,
          memory: this.#options.memory?.prompt(),
        }),
        signal: this.#abort.signal,
      });
      const draft = cleanDraft(answer);
      if (!draft)
        throw new RpcError(
          'bad_request',
          'The model wrote no reply. Try again.',
        );
      // A reply or forward sent meanwhile (another window) wins over the
      // new draft.
      if (sent() === before) this.#store.setDraft(id, draft);
      return { draft };
    } finally {
      this.#drafting.delete(id);
    }
  }

  /** Stops work on its way before the host stops. */
  close(): void {
    this.#abort.abort();
  }

  async #triageAll(ai: AiChoice): Promise<MailTriageResult> {
    let triaged = 0;
    let skipped = 0;
    for (const id of this.#store.untriaged(MAX_MAIL_TRIAGE)) {
      let opened: OpenedMessage;
      try {
        opened = await this.#options.mail.open(id);
      } catch {
        // Gone from the server, or unreadable: the next one may still work.
        skipped += 1;
        continue;
      }
      try {
        const answer = await this.#options.ai.complete(ai, {
          ...triageCompletion(forModel(opened)),
          signal: this.#abort.signal,
        });
        const found = parseTriage(answer);
        if (!found) {
          skipped += 1;
          continue;
        }
        this.#store.setTriage(id, found.triage, found.summary);
        triaged += 1;
        this.#options.changed();
      } catch (error) {
        // Claude Code signed out or a model that fails fails for every message.
        const reason =
          error instanceof RpcError ? error.message : 'The model failed.';
        return { triaged, skipped, error: reason };
      }
    }
    return { triaged, skipped };
  }

  /** Passages from the workspace that look related to the message. */
  async #notes(message: MailForModel) {
    if (!this.#options.semantic) return [];
    const query = `${message.subject}\n${message.text.slice(0, 1_000)}`;
    try {
      const hits = await this.#options.semantic.search(query, DRAFT_NOTES);
      return hits.map((hit) => ({ title: hit.title, passage: hit.snippet }));
    } catch {
      // Search by meaning is a help, not a need: draft without it.
      return [];
    }
  }
}

function forModel({ row, body }: OpenedMessage): MailForModel {
  return {
    from: row.from,
    subject: row.subject,
    date: row.date,
    text: body.text,
  };
}
