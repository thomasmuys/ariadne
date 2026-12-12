import {
  cloneAddress,
  type CloneTarget,
  type Project,
} from '@ariadne/contracts';
import type { AriadneBridge } from '../../ipc.ts';
import { button, el } from '../dom.ts';
import { errorText } from '../error-text.ts';
import { showFieldProblem } from '../field-problem/field-problem.ts';
import { latestAnswer } from '../latest-answer.ts';

/** How long typing must pause before the folder is worked out again. */
const TYPING_PAUSE_MS = 150;

export interface CloneFormOptions {
  api: Pick<AriadneBridge, 'call' | 'pickFolders'>;
  project: Pick<Project, 'id' | 'name'>;
  /** What to start with: an address and folder from a clone that failed. */
  retry?: { address: string; folder: string } | undefined;
  /** Whether the dialog is still open, for answers on their way. */
  isOpen(): boolean;
  /** Starts the clone; rejects with words for the user. */
  start(address: string, folder: string): Promise<void>;
  onError(error: unknown): void;
}

/** The dialog's first step: the address, and the folder it goes to. */
export interface CloneForm {
  /** The fields, for the dialog's body. */
  readonly fields: HTMLElement[];
  /** The **Clone** button, for the dialog's actions. */
  readonly cloneButton: HTMLButtonElement;
  readonly address: HTMLInputElement;
  /** Works the folder out again, as when the form shows. */
  refresh(): void;
  /** **Change…**: picks the folder the clone goes in. */
  pickParent(): Promise<void>;
  dispose(): void;
}

/**
 * The address field and the folder line of **Add repository…** (#1199).
 * The folder follows the address as it is typed (`~/Code/<name>`, or under
 * the folder **Change…** picked); an address Git must not get, or a folder
 * that holds files, says so before anything starts.
 */
export function createCloneForm(options: CloneFormOptions): CloneForm {
  const { api, project } = options;
  const targets = latestAnswer(options.isOpen);
  const address = el('input', {
    type: 'text',
    id: 'clone-address',
    className: 'field',
    placeholder: 'https://github.com/owner/name or owner/name',
    spellcheck: false,
    autocomplete: 'off',
    value: options.retry?.address ?? '',
  });
  const who = el('p', { className: 'hint', id: 'clone-who' });
  address.setAttribute('aria-describedby', who.id);
  const folderText = el('span', {
    className: 'folder-path',
    id: 'clone-folder',
  });
  const change = button('Change…', () => void pickParent());
  change.className = 'quiet small';
  change.setAttribute('aria-label', 'Change the folder');
  const problem = el('p', { className: 'clone-problem', hidden: true });
  problem.setAttribute('role', 'alert');
  const cloneButton = button('Clone', () => void submit(), {
    className: 'primary',
  });
  let parent = options.retry && parentOf(options.retry.folder);
  let typing: ReturnType<typeof setTimeout> | undefined;

  function say(words: string): void {
    problem.hidden = words === '';
    problem.textContent = words;
  }

  /** Where the typed address would go; undefined while it is not one. */
  async function refreshTarget(): Promise<CloneTarget | undefined> {
    const parsed = cloneAddress(address.value);
    const asked = targets.ask();
    if (typeof parsed === 'string') {
      folderText.textContent = 'Type an address to see where it goes.';
      who.textContent = '';
      say('');
      change.disabled = true;
      return undefined;
    }
    change.disabled = false;
    const target = await api.call('repositories.cloneTarget', {
      projectId: project.id,
      name: parsed.name,
      ...(parent === undefined ? {} : { parent }),
    });
    if (asked.stale()) return undefined;
    folderText.textContent = target.folder;
    who.textContent = `Clones as ${target.identityName}${target.github === null ? '' : ` (GitHub: ${target.github})`}.`;
    say(
      target.taken
        ? 'Those folders already hold files. Pick another folder.'
        : '',
    );
    return target;
  }

  async function pickParent(): Promise<void> {
    try {
      const [picked] = await api.pickFolders('clone');
      if (picked === undefined || !options.isOpen()) return;
      parent = picked;
      await refreshTarget();
      change.focus();
    } catch (error) {
      options.onError(error);
    }
  }

  async function submit(): Promise<void> {
    // Enter and a click can both arrive while a start is on its way.
    if (cloneButton.disabled) return;
    const typed = address.value;
    const parsed = cloneAddress(typed);
    if (typeof parsed === 'string') {
      showFieldProblem(address, parsed);
      address.focus();
      return;
    }
    cloneButton.disabled = true;
    cloneButton.textContent = 'Starting…';
    try {
      const target = await refreshTarget();
      if (target === undefined || target.taken) change.focus();
      else await options.start(typed, target.folder);
    } catch (error) {
      if (options.isOpen()) say(errorText(error));
    } finally {
      cloneButton.disabled = false;
      cloneButton.textContent = 'Clone';
    }
  }

  address.addEventListener('input', () => {
    showFieldProblem(address, '');
    clearTimeout(typing);
    typing = setTimeout(
      () => void refreshTarget().catch(options.onError),
      TYPING_PAUSE_MS,
    );
  });
  address.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    void submit();
  });

  return {
    fields: layOut({ address, who, folderText, change, problem }),
    cloneButton,
    address,
    refresh: () => void refreshTarget().catch(options.onError),
    pickParent,
    dispose: () => clearTimeout(typing),
  };
}

/** The form's fields in order, with their labels. */
function layOut(parts: {
  address: HTMLInputElement;
  who: HTMLElement;
  folderText: HTMLElement;
  change: HTMLButtonElement;
  problem: HTMLElement;
}): HTMLElement[] {
  return [
    el(
      'label',
      { htmlFor: parts.address.id, className: 'clone-label' },
      'Repository address',
    ),
    parts.address,
    parts.who,
    el('span', { className: 'clone-label' }, 'Folder'),
    el('div', { className: 'clone-folder' }, parts.folderText, parts.change),
    parts.problem,
  ];
}

/** The folder a path sits in, on either kind of separator. */
function parentOf(path: string): string | undefined {
  const at = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'));
  return at > 0 ? path.slice(0, at) : undefined;
}
