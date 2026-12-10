import { embedFor } from '@ariadne/editor';

export interface EmbedPrompt {
  /**
   * Shows the field near `at` and resolves to the address typed, or to
   * undefined when the user cancels (Escape, or clicking elsewhere).
   */
  ask(at: {
    left: number;
    top: number;
    bottom: number;
  }): Promise<string | undefined>;
  /** Closes the field as a cancel. */
  cancel(): void;
}

/**
 * A small field for the address an embed shows: a YouTube or Vimeo link
 * becomes a player, any other web link a card. Enter accepts, Escape cancels.
 */
export function createEmbedPrompt(root: HTMLFormElement): EmbedPrompt {
  root.classList.add('embed-prompt', 'menu');
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-label', 'Embed a link');
  root.hidden = true;
  const input = document.createElement('input');
  input.type = 'text';
  input.inputMode = 'url';
  input.spellcheck = false;
  input.placeholder = 'Paste a YouTube, Vimeo or web link';
  input.setAttribute('aria-label', 'Link to embed');
  const message = document.createElement('p');
  message.className = 'embed-message';
  message.setAttribute('role', 'status');
  message.textContent = 'Enter to embed, Escape to cancel';
  root.replaceChildren(input, message);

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
    if (!embedFor(value)) {
      message.textContent =
        'That is not a web link. Try one that starts with https://';
      root.dataset.invalid = 'true';
      return;
    }
    close(value);
  });
  input.addEventListener('input', () => {
    delete root.dataset.invalid;
    message.textContent = 'Enter to embed, Escape to cancel';
  });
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
    ask(at) {
      close(undefined);
      input.value = '';
      delete root.dataset.invalid;
      message.textContent = 'Enter to embed, Escape to cancel';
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
