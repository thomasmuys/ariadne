import type { AssistantChoice, ConversationMessage } from '@ariadne/contracts';
import { button, el } from '../../dom.ts';
import { icon, iconButton } from '../../icons.ts';
import { createMenu, type MenuChoice } from '../../menu-button.ts';

/** A model Retry's menu offers, as the Model menu lists it. */
export interface RetryModel {
  ai: AssistantChoice;
  /** Its name in the menu, such as `Default model`. */
  label: string;
  /** The connection it runs through, which heads its group. */
  group?: string | undefined;
}

export interface AnswerActions {
  /** Shows `answer` in place of the other answers to its question. */
  showAnswer(answer: ConversationMessage): void;
  /** Asks the last question again, of `ai` or whoever gave `answer`. */
  retry(answer: ConversationMessage, ai?: AssistantChoice): void;
  /** The models Retry's menu offers, in the Model menu's order. */
  models(): readonly RetryModel[];
  /** Who gave an answer, as the Model menu names it; undefined when unknown. */
  modelName(ai: AssistantChoice | null): string | undefined;
}

/** Retry and its menu of other models, made once and moved to the last answer. */
export interface RetryControls {
  readonly element: HTMLElement;
  /** Whether its menu is open: the transcript holds redraws meanwhile. */
  readonly isOpen: boolean;
  /**
   * Points Retry at `answer`, the shown answer to the last question.
   * Answers with a note to show beside it, when that answer's changes stay.
   */
  set(answer: ConversationMessage): HTMLElement[];
  close(): void;
}

/**
 * Retry, which asks the last question again with the model that gave the
 * shown answer, and beside it a menu of every model, to ask another one.
 * `closed` runs once the menu closes, for a redraw it held back.
 */
export function createRetryControls(
  actions: AnswerActions,
  closed: () => void,
): RetryControls {
  let answer: ConversationMessage | undefined;
  const retry = button('Retry', () => answer && actions.retry(answer), {
    className: 'quiet small',
  });
  retry.dataset['focusKey'] = 'retry';
  const more = button('', () => (menu.isOpen ? menu.close(true) : open()), {
    className: 'quiet small chat-retry-more',
  });
  more.append(icon('chevronDown'));
  more.dataset['focusKey'] = 'retry-models';
  more.setAttribute('aria-label', 'Ask another model');
  more.title = 'Ask another model';
  more.setAttribute('aria-haspopup', 'menu');
  more.setAttribute('aria-expanded', 'false');
  const list = el('div', { className: 'menu chat-retry-menu' });
  list.setAttribute('aria-label', 'Ask again with');
  const menu = createMenu<MenuChoice & { ai: AssistantChoice }>({
    menu: list,
    choices: () => menuChoices(actions.models()),
    choose: (choice) => answer && actions.retry(answer, choice.ai),
    opener: () => more,
    closed,
  });
  const open = (focus: 'first' | 'last' = 'first') => menu.open(focus);
  more.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      open(event.key === 'ArrowDown' ? 'first' : 'last');
    }
  });
  const element = el('span', { className: 'chat-retry' }, retry, more, list);
  const note = el('span', {
    className: 'chat-retry-note',
    textContent:
      'Its changes stay when you retry. Undo them first if the new answer should make them again.',
  });
  return {
    element,
    get isOpen() {
      return menu.isOpen;
    },
    set(next) {
      answer = next;
      const name = actions.modelName(next.ai);
      retry.title = name ? `Ask again with ${name}` : 'Ask again';
      return next.changes.some((c) => !c.undone) ? [note] : [];
    },
    close: () => menu.close(false),
  };
}

/** The models as menu entries, each group headed by its connection once. */
function menuChoices(
  models: readonly RetryModel[],
): (MenuChoice & { ai: AssistantChoice })[] {
  return models.map((model, index) => ({
    label: model.label,
    ai: model.ai,
    ...(model.group && model.group !== models[index - 1]?.group
      ? { group: model.group }
      : {}),
  }));
}

/**
 * Under the answer shown for a question: when it has several, Previous
 * and Next with "2 of 3" and who gave it; `save` (Save to page) when the
 * answer has text; under the last question's, `retry`. Nothing when none
 * applies.
 */
export function answerBar(
  answers: readonly ConversationMessage[],
  shown: ConversationMessage,
  actions: AnswerActions,
  {
    retry,
    save,
  }: { retry: RetryControls | undefined; save: HTMLElement | undefined },
): HTMLElement[] {
  const parts: HTMLElement[] = [];
  if (answers.length > 1) parts.push(...answerSwitch(answers, shown, actions));
  if (save) parts.push(save);
  if (retry) parts.push(retry.element, ...retry.set(shown));
  if (parts.length === 0) return [];
  return [el('div', { className: 'chat-answer-bar' }, ...parts)];
}

/** Previous and Next between a question's answers, and who gave this one. */
function answerSwitch(
  answers: readonly ConversationMessage[],
  shown: ConversationMessage,
  actions: AnswerActions,
): HTMLElement[] {
  const at = answers.indexOf(shown);
  const step = (by: -1 | 1, name: 'chevronLeft' | 'chevronRight') => {
    const target = answers[at + by];
    const label = by < 0 ? 'Previous answer' : 'Next answer';
    const control = iconButton(name, label);
    control.classList.add('small');
    // Stays focusable at either end, where it does nothing.
    if (!target) control.setAttribute('aria-disabled', 'true');
    control.dataset['focusKey'] = `${label}-${answers[0]?.id ?? 0}`;
    control.addEventListener('click', () => {
      if (target) actions.showAnswer(target);
    });
    return control;
  };
  const name = actions.modelName(shown.ai);
  const nav = el(
    'span',
    { className: 'chat-answer-switch' },
    step(-1, 'chevronLeft'),
    el('span', {
      className: 'chat-answer-count',
      textContent: `${at + 1} of ${answers.length}`,
    }),
    step(1, 'chevronRight'),
  );
  nav.setAttribute('role', 'group');
  nav.setAttribute('aria-label', `Answer ${at + 1} of ${answers.length}`);
  return [
    nav,
    ...(name
      ? [el('span', { className: 'chat-answer-model', textContent: name })]
      : []),
  ];
}
