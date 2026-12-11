import { embedFor, type EmbedKind } from '@ariadne/editor';

export interface EmbedPrompt {
  /**
   * Shows the field near `at` and resolves to the address typed, or to
   * undefined when the user cancels (Escape, or clicking elsewhere). `kind`
   * says what it becomes: a video or link card, or a live web page.
   */
  ask(
    at: { left: number; top: number; bottom: number },
    kind?: EmbedKind,
  ): Promise<string | undefined>;
  /** Closes the field as a cancel. */
  cancel(): void;
}

/** What the field says for each kind of embed. */
const WORDING: Record<EmbedKind, { placeholder: string; label: string }> = {
  embed: {
    placeholder: 'Paste a YouTube, Vimeo or web link',
    label: 'Embed a link',
  },
  web: {
    placeholder: "Paste the web page's address",
    label: 'Show a live web page',
  },
};

/**
 * A small field for the address an embed shows: for Embed, a YouTube or
 * Vimeo link becomes a player and any other web link a card; for Web page,
 * the page itself. Enter accepts, Escape cancels.
 */
export function createEmbedPrompt(root: HTMLFormElement): EmbedPrompt {
  root.classList.add('embed-prompt', 'menu');
  root.setAttribute('role', 'dialog');
  root.hidden = true;
  const input = document.createElement('input');
  input.type = 'text';
  input.className = 'field';
  input.inputMode = 'url';
  input.spellcheck = false;
  input.setAttribute('aria-label', 'Link to embed');
  const message = document.createElement('p');
  message.className = 'embed-message';
  message.id = `${root.id || 'embed-prompt'}-message`;
  message.setAttribute('role', 'status');
  input.setAttribute('aria-describedby', message.id);
  root.replaceChildren(input, message);

  /** Says what is wrong in the message line and marks the field, or how to go on. */
  const say = (problem?: string) => {
    message.textContent = problem ?? 'Enter to embed, Escape to cancel';
    if (problem) {
      root.dataset.invalid = 'true';
      input.setAttribute('aria-invalid', 'true');
    } else {
      delete root.dataset.invalid;
      input.removeAttribute('aria-invalid');
    }
  };
  say();

  let settle: ((url: string | undefined) => void) | undefined;

  const close = (url: string | undefined) => {
    const done = settle;
    settle = undefined;
    root.hidden = true;
    done?.(url);
  };

  root.addEventListener('submit', (event) => {
    event.preventDefault();
    const value = input.value.trim();
    if (!embedFor(value))
      return say('That is not a web link. Try one that starts with https://');
    close(value);
  });
  input.addEventListener('input', () => say());
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      close(undefined);
    }
  });
  // Clicking elsewhere in the app cancels. Switching to another app (to
  // copy a link) does not: the window loses focus, but the field keeps it.
  root.addEventListener('focusout', (event) => {
    if (root.contains(event.relatedTarget as Node | null)) return;
    setTimeout(() => {
      if (document.hasFocus() && !root.contains(document.activeElement)) {
        close(undefined);
      }
    });
  });

  return {
    ask(at, kind = 'embed') {
      close(undefined);
      root.setAttribute('aria-label', WORDING[kind].label);
      input.placeholder = WORDING[kind].placeholder;
      input.value = '';
      say();
      root.hidden = false;
      const width = Math.min(360, window.innerWidth - 16);
      root.style.width = `${width}px`;
      root.style.left = `${Math.max(8, Math.min(at.left, window.innerWidth - width - 8))}px`;
      // Below the line, or above it when there is no room below.
      const height = root.offsetHeight || 64;
      const below = at.bottom + 4;
      root.style.top = `${
        below + height > window.innerHeight - 8
          ? Math.max(8, at.top - height - 4)
          : below
      }px`;
      input.focus();
      return new Promise((resolve) => (settle = resolve));
    },
    cancel: () => close(undefined),
  };
}
