import {
  projectIdentity,
  type IdentitySetup,
  type IdentitySuggestion,
  type Project,
} from '@ariadne/contracts';
import type { AriadneBridge } from '../../ipc.ts';
import { button, el } from '../dom.ts';
import { identitySetup } from './identity-setup.ts';
import { latestAnswerPer } from '../latest-answer.ts';

/**
 * After a folder is linked, the Projects view asks the host whether the
 * folder's GitHub owner points at another identity, and offers it on the
 * project with one click to accept. Ariadne never switches on its own.
 */

/** A suggestion as shown: the identity's name, or none once it no longer fits. */
export function shownSuggestion(
  suggestion: IdentitySuggestion,
  project: Pick<Project, 'identityId'>,
  setup: IdentitySetup | undefined,
): { name: string; owner: string } | undefined {
  if (!setup) return undefined;
  const identity = setup.identities.find(
    (one) => one.id === suggestion.identityId,
  );
  // Deleted, or the project already works as it.
  if (!identity) return undefined;
  if (projectIdentity(setup, project.identityId)?.id === identity.id)
    return undefined;
  return { name: identity.name, owner: suggestion.owner };
}

export interface IdentitySuggestions {
  /** Asks about `projectId` after a link; `changed` runs when it answers. */
  ask(projectId: string): void;
  /**
   * The offer on `project`, or null. `use` saves the pick; the offer goes
   * once it is saved or the user says not now.
   */
  element(
    project: Project,
    use: (identityId: string) => Promise<unknown>,
  ): HTMLElement | null;
}

export function createIdentitySuggestions({
  api,
  changed,
}: {
  api: Pick<AriadneBridge, 'call'>;
  /** A suggestion came or went: the view redraws when it can. */
  changed: () => void;
}): IdentitySuggestions {
  const offers = new Map<string, IdentitySuggestion>();
  /** Each project's latest question, so an older answer is dropped. */
  const suggestions = latestAnswerPer<string>();

  const drop = (projectId: string) => {
    // A question still on its way must not bring the offer back.
    suggestions.drop(projectId);
    if (offers.delete(projectId)) changed();
  };
  /** The offer's buttons are gone: the keyboard goes to the identity field. */
  const dropAndFocus = (projectId: string) => {
    drop(projectId);
    document
      .querySelector<HTMLElement>(
        `[data-focus-key="${CSS.escape(`${projectId}:identity`)}"]`,
      )
      ?.focus();
  };

  return {
    ask(projectId) {
      const asked = suggestions.ask(projectId);
      api.call('identities.suggest', { projectId }).then(
        (suggestion) => {
          if (asked.stale()) return;
          if (suggestion) offers.set(projectId, suggestion);
          else offers.delete(projectId);
          changed();
        },
        (error: unknown) => {
          // Only a hint: linking worked, so the view shows no error.
          console.warn('[identities] no suggestion', error);
        },
      );
    },
    element(project, use) {
      const suggestion = offers.get(project.id);
      if (!suggestion) return null;
      const shown = shownSuggestion(suggestion, project, identitySetup());
      if (!shown) return null;
      const accept = button(`Use ${shown.name}`, () => {
        accept.disabled = true;
        use(suggestion.identityId).then(
          () => dropAndFocus(project.id),
          // The view reports the error; the offer stays to try again.
          () => (accept.disabled = false),
        );
      });
      accept.className = 'small';
      accept.dataset.focusKey = `${project.id}:identity-suggestion`;
      accept.setAttribute(
        'aria-label',
        `Use ${shown.name}, the suggested identity for ${project.name}`,
      );
      const dismiss = button('Not now', () => dropAndFocus(project.id));
      dismiss.className = 'quiet small';
      dismiss.setAttribute(
        'aria-label',
        `Not now, keep the identity of ${project.name}`,
      );
      return el(
        'div',
        { className: 'identity-suggestion' },
        el('span', {
          textContent: `This repository is under ${shown.owner} on GitHub, where ${shown.name} has worked before.`,
        }),
        el(
          'span',
          { className: 'identity-suggestion-actions' },
          accept,
          dismiss,
        ),
      );
    },
  };
}
