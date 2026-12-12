import {
  AssistantPrompts,
  MAX_ASSISTANT_PROMPTS,
  type AssistantPrompt,
  type RpcParams,
} from '@ariadne/contracts';
import { eq } from 'drizzle-orm';
import type { WorkspaceDb } from '../db/index.ts';
import { workspaceMeta } from '../db/schema.ts';
import { RpcError } from '../rpc.ts';

const KEY = 'ai.assistantPrompts';
type Change = RpcParams<'assistantPrompts.change'>;

/** A single ordered setting. Apply one change to the latest list, so
 * simultaneous saves from different windows keep both questions. */
export class AssistantPromptStore {
  readonly #db: WorkspaceDb;

  constructor(db: WorkspaceDb) {
    this.#db = db;
  }

  list(): AssistantPrompt[] {
    const row = this.#db
      .select()
      .from(workspaceMeta)
      .where(eq(workspaceMeta.key, KEY))
      .get();
    return row ? AssistantPrompts.parse(JSON.parse(row.value)) : [];
  }

  change(change: Change): AssistantPrompt[] {
    const items = this.list();
    applyChange(items, change);
    const value = JSON.stringify(items);
    this.#db
      .insert(workspaceMeta)
      .values({ key: KEY, value })
      .onConflictDoUpdate({ target: workspaceMeta.key, set: { value } })
      .run();
    return items;
  }
}

function applyChange(items: AssistantPrompt[], change: Change): void {
  const adding = change.kind === 'add';
  const index = adding
    ? items.length
    : items.findIndex(
        (p) => p.id === change.id && p.revision === change.revision,
      );
  if (index < 0)
    throw new RpcError(
      'bad_request',
      'This prompt changed in another window. Open it again or save a copy.',
    );
  if (change.kind === 'delete') {
    items.splice(index, 1);
    return;
  }
  if (change.kind === 'move') {
    const to = index + change.step;
    if (items[to]) items.splice(to, 0, ...items.splice(index, 1));
    return;
  }
  if (adding && items.length >= MAX_ASSISTANT_PROMPTS)
    throw new RpcError(
      'bad_request',
      'Delete a saved prompt before adding another.',
    );
  const { name, text, ai } = change;
  if (
    items.some(
      (p, i) => i !== index && p.name.toLowerCase() === name.toLowerCase(),
    )
  )
    throw new RpcError(
      'bad_request',
      'Choose another name. A prompt already has this name.',
    );
  const prompt = {
    id: adding ? crypto.randomUUID() : change.id,
    revision: crypto.randomUUID(),
    name,
    text,
    ai,
  };
  if (adding) items.splice(change.at ?? items.length, 0, prompt);
  else items[index] = prompt;
}
