/**
 * The empty state (docs/design.md, Components): what stands in for a list
 * with nothing in it yet. One sentence on what goes here and, unless a field
 * that adds items already sits right above it, the action that adds the
 * first one.
 */

export interface EmptyStateAction {
  /** The button's text, which is also its name. */
  label: string;
  run(): void;
}

export interface EmptyState {
  readonly element: HTMLElement;
  /** The action's button, if there is one. */
  readonly button: HTMLButtonElement | undefined;
  /** Shows or hides it; a hidden empty state keeps its place in the DOM. */
  show(shown: boolean): void;
  /** Changes the sentence, for one that depends on what the view shows. */
  say(text: string): void;
}

export interface EmptyStateOptions {
  text: string;
  action?: EmptyStateAction;
  /** The smaller form for narrow columns: the sidebar, a list beside a pane. */
  compact?: boolean;
  /** Starts hidden, for a view that doesn't know yet whether it is empty. */
  hidden?: boolean;
}

export function createEmptyState({
  text,
  action,
  compact = false,
  hidden = false,
}: EmptyStateOptions): EmptyState {
  const element = document.createElement('div');
  element.className = compact ? 'empty-state compact' : 'empty-state';
  element.hidden = hidden;
  const sentence = document.createElement('p');
  sentence.className = 'empty-state-text';
  sentence.textContent = text;
  element.append(sentence);
  let button: HTMLButtonElement | undefined;
  if (action) {
    button = document.createElement('button');
    button.type = 'button';
    if (compact) button.className = 'small';
    button.textContent = action.label;
    button.addEventListener('click', () => action.run());
    element.append(button);
  }
  return {
    element,
    button,
    show(shown) {
      element.hidden = !shown;
    },
    say(words) {
      sentence.textContent = words;
    },
  };
}
