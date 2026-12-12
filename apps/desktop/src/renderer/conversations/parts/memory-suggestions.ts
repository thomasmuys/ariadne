import type { ConversationMessage, MemoryScope } from '@ariadne/contracts';
import type { AriadneBridge } from '../../../ipc.ts';
import { el } from '../../dom.ts';
import type { OpenConversation } from '../state/conversation-state.ts';

export interface MemoryAnswers {
  /**
   * Saves a suggested fact to a Memory page (in a project's chat, where
   * `scope` says), or dismisses it.
   */
  answerMemory(
    messageId: number,
    index: number,
    save: boolean,
    scope?: MemoryScope,
  ): void;
  /**
   * Suggestions whose answer is on its way, by `messageId:index`: true
   * while saving, false while dismissing.
   */
  readonly answeringMemory: ReadonlyMap<string, boolean>;
  /** Where the user chose to save a suggestion, by `messageId:index`. */
  readonly memoryScopes: ReadonlyMap<string, MemoryScope>;
  /** Picks **This project** or **Everywhere** for a suggestion. */
  chooseScope(messageId: number, index: number, scope: MemoryScope): void;
  /**
   * Opens a Memory page: project `projectId`'s for `project`, or else the
   * user's own.
   */
  openMemory(scope?: MemoryScope, projectId?: string | null): void;
}

/** What the rows need: the answers, and the conversation's own project. */
export type MemoryRowOptions = MemoryAnswers & {
  projectId?: (() => string | null) | undefined;
};

const key = (messageId: number, index: number) => `${messageId}:${index}`;

/** The two places a fact in a project's chat can go. */
const PLACES: readonly { scope: MemoryScope; text: string; about: string }[] = [
  {
    scope: 'project',
    text: 'This project',
    about: 'Save to the project’s Memory page, for its chats and runs',
  },
  {
    scope: 'everywhere',
    text: 'Everywhere',
    about: 'Save to your own Memory page, for every chat',
  },
];

/**
 * Facts a reply suggested remembering, one row each: the fact, then (in a
 * project's chat) **This project** or **Everywhere**, the likely one picked,
 * then Save to memory and Dismiss, or what the user chose. Each control
 * carries `data-change`, ending in the answer it gives or shows, so a
 * redraw puts focus back where it was: on Open Memory after Save, on "Not
 * saved" after Dismiss.
 */
export function memorySuggestions(
  message: ConversationMessage,
  answers: MemoryRowOptions,
): HTMLElement[] {
  if (message.memory.length === 0) return [];
  const rows = message.memory.map((suggestion, index) => {
    const id = `memory:${key(message.id, index)}`;
    // Where is asked only while the chat is in a project.
    const scope =
      answers.projectId?.() == null
        ? undefined
        : suggestion.scope &&
          (answers.memoryScopes.get(key(message.id, index)) ??
            suggestion.scope);
    const fact = el('span', {
      className: 'chat-change-what',
      textContent: suggestion.text,
    });
    const actions: HTMLElement[] =
      suggestion.status === 'saved'
        ? [
            el('span', {
              className: 'chat-change-state',
              textContent: savedText(suggestion.scope),
            }),
            rowButton('Open Memory', `${id}:save`, () =>
              answers.openMemory(suggestion.scope, answers.projectId?.()),
            ),
          ]
        : suggestion.status === 'dismissed'
          ? [notSaved(`${id}:dismiss`)]
          : suggestedActions(message.id, index, {
              answers,
              id,
              scope,
              about: suggestion.text,
            });
    return el(
      'li',
      {
        className:
          suggestion.status === 'dismissed'
            ? 'chat-change undone'
            : 'chat-change',
      },
      fact,
      el('span', { className: 'chat-change-actions' }, ...actions),
    );
  });
  const list = el('ul', { className: 'chat-changes' }, ...rows);
  list.setAttribute('aria-label', 'Suggested for your memory');
  return [
    el(
      'div',
      { className: 'chat-refs' },
      el('span', { className: 'chat-refs-label', textContent: 'Remember?' }),
      list,
    ),
  ];
}

/** What a saved row says: where it went. */
const savedText = (scope: MemoryScope | undefined) =>
  scope === 'project'
    ? 'Saved to project memory'
    : scope === 'everywhere'
      ? 'Saved to your memory'
      : 'Saved';

/** Where to save, if the reply was in a project, then Save and Dismiss. */
function suggestedActions(
  messageId: number,
  index: number,
  {
    answers,
    id,
    scope,
    about,
  }: {
    answers: MemoryAnswers;
    id: string;
    scope: MemoryScope | undefined;
    about: string;
  },
): HTMLElement[] {
  const pending = answers.answeringMemory.get(key(messageId, index));
  const busy = pending !== undefined;
  const where = scope
    ? [placeChoice(messageId, index, { answers, id, scope, busy })]
    : [];
  return [
    ...where,
    rowButton(
      pending === true ? 'Saving…' : 'Save to memory',
      `${id}:save`,
      () => answers.answerMemory(messageId, index, true, scope),
      { busy, about },
    ),
    rowButton(
      pending === false ? 'Dismissing…' : 'Dismiss',
      `${id}:dismiss`,
      () => answers.answerMemory(messageId, index, false),
      { busy, about },
    ),
  ];
}

/** **This project** or **Everywhere**, as two buttons of which one is pressed. */
function placeChoice(
  messageId: number,
  index: number,
  {
    answers,
    id,
    scope,
    busy,
  }: { answers: MemoryAnswers; id: string; scope: MemoryScope; busy: boolean },
): HTMLElement {
  const group = el('span', { className: 'segmented memory-place' });
  group.setAttribute('role', 'group');
  group.setAttribute('aria-label', 'Where to remember it');
  for (const place of PLACES) {
    const b = rowButton(
      place.text,
      `${id}:place:${place.scope}`,
      () => answers.chooseScope(messageId, index, place.scope),
      { busy },
    );
    b.className = 'small';
    b.title = place.about;
    b.setAttribute('aria-pressed', String(place.scope === scope));
    group.append(b);
  }
  return group;
}

/**
 * What a dismissed row says. It takes focus from the Dismiss button that
 * made it, so a redraw does not drop focus to the page.
 */
function notSaved(change: string): HTMLElement {
  const state = el('span', {
    className: 'chat-change-state',
    textContent: 'Not saved',
  });
  state.tabIndex = -1;
  state.dataset['change'] = change;
  return state;
}

function rowButton(
  text: string,
  change: string,
  press: () => void,
  { busy = false, about }: { busy?: boolean; about?: string } = {},
): HTMLButtonElement {
  const button = el('button', {
    type: 'button',
    className: 'quiet small',
    textContent: text,
  });
  // Not `disabled`, which would drop focus while the answer is on its way.
  if (busy) button.setAttribute('aria-disabled', 'true');
  // Starts with the visible words, so voice control finds it.
  if (about) button.setAttribute('aria-label', `${text}, ${about}`);
  button.dataset['change'] = change;
  button.addEventListener('click', () => {
    if (!busy) press();
  });
  return button;
}

/** Saving and dismissing what replies suggested remembering, under replies. */
/** How many unsaved place choices a window keeps. */
const MAX_SCOPES = 50;

export function createMemoryAnswers({
  api,
  onError,
  open,
  openPage,
  visible,
  redraw,
}: {
  api: Pick<AriadneBridge, 'call'>;
  onError(error: unknown): void;
  /** The open conversation. */
  open: () => OpenConversation;
  openPage(id: string): void;
  /** Whether the conversation is on screen: Memory opens only from there. */
  visible(): boolean;
  redraw(): void;
}): MemoryAnswers {
  const answeringMemory = new Map<string, boolean>();
  const memoryScopes = new Map<string, MemoryScope>();
  let opening = false;
  return {
    answeringMemory,
    memoryScopes,
    chooseScope(messageId, index, scope) {
      const at = key(messageId, index);
      memoryScopes.delete(at);
      memoryScopes.set(at, scope);
      // Choices left unsaved are kept for the newest few only.
      for (const old of memoryScopes.keys()) {
        if (memoryScopes.size <= MAX_SCOPES) break;
        memoryScopes.delete(old);
      }
      redraw();
    },
    answerMemory(messageId, index, save, scope) {
      const busy = key(messageId, index);
      if (answeringMemory.has(busy)) return;
      answeringMemory.set(busy, save);
      const target = open();
      redraw();
      api
        .call('conversations.answerMemory', {
          messageId,
          index,
          save,
          ...(scope ? { scope } : {}),
        })
        .then(({ conversationId, message }) => {
          memoryScopes.delete(busy);
          // The host's event may come first or after: either fills it in.
          if (conversationId === target.id) target.add(message);
        })
        .catch(onError)
        .finally(() => {
          answeringMemory.delete(busy);
          redraw();
        });
    },
    openMemory(scope, project) {
      if (opening) return;
      opening = true;
      (scope === 'project' && project
        ? api.call('projects.openMemory', { projectId: project })
        : api.call('memory.open')
      )
        .then((page) => {
          // Left the conversation meanwhile: the user has moved on.
          if (visible()) openPage(page.id);
        })
        .catch(onError)
        .finally(() => (opening = false));
    },
  };
}
