import {
  AiChoice,
  PROVIDERS,
  type AssistantChoice,
  type Project,
  type ProviderId,
} from '@ariadne/contracts';
import { el, option } from './dom.ts';

/**
 * A project's AI model, as the assistant and Mail start with it: the
 * provider and model in one select value, and following the chosen project
 * as the user switches.
 */

/** What the assistant follows: the chosen project and its model. */
export interface ProjectAi {
  /** Changes when the user picks another project or changes its model. */
  key: string;
  /** The project's model; null when it has none or no project is chosen. */
  choice: AiChoice | null;
}

/** Where Settings keep the last provider and model the user picked. */
export const AI_CHOICE_KEY = 'ariadne:ai-choice';

/**
 * The provider and model the user last picked in Settings, or the
 * first offered when there is none.
 */
export function lastAiChoice(storage: Pick<Storage, 'getItem'>): {
  provider: ProviderId;
  model: string;
} {
  try {
    const raw = JSON.parse(storage.getItem(AI_CHOICE_KEY) ?? '{}') as {
      provider?: unknown;
      model?: unknown;
    };
    const provider = PROVIDERS.find((p) => p.id === raw.provider);
    if (provider && typeof raw.model === 'string') {
      return { provider: provider.id, model: raw.model };
    }
  } catch {
    // Unreadable: fall through to the default.
  }
  const first = PROVIDERS[0]!;
  return { provider: first.id, model: first.models[0]!.id };
}

/** The chosen project's model, as the assistant and Mail follow it. */
export function projectAi(
  projects: readonly Project[],
  selected: string | undefined,
): ProjectAi {
  const choice = projects.find((p) => p.id === selected)?.ai ?? null;
  return {
    key: `${selected ?? ''}|${choice ? choiceValue(choice) : ''}`,
    choice,
  };
}

/**
 * Calls `apply` with the chosen project's model each time the project or
 * its model changed since the last call that applied one.
 */
export function followProjectAi(
  read: () => ProjectAi,
  apply: (choice: AiChoice | null) => void,
): () => void {
  let applied: string | undefined;
  return () => {
    const { key, choice } = read();
    if (key === applied) return;
    applied = key;
    apply(choice);
  };
}

/** A choice as one select value. Provider ids hold no colon; models may. */
export function choiceValue({ provider, model }: AiChoice): string {
  return `${provider}:${model}`;
}

/** The choice a select value stands for; null for none or a bad value. */
export function choiceFrom(value: string): AiChoice | null {
  const colon = value.indexOf(':');
  if (colon < 0) return null;
  const parsed = AiChoice.safeParse({
    provider: value.slice(0, colon),
    model: value.slice(colon + 1),
  });
  return parsed.success ? parsed.data : null;
}

/**
 * Fills `select` with every provider's models, grouped by provider, after
 * an option for none, and selects `choice`. `localModels` are the ones the
 * local server listed.
 */
export function fillChoices(
  select: HTMLSelectElement,
  none: string,
  choice: AiChoice | null,
  localModels: readonly string[] = [],
): void {
  select.replaceChildren(
    option(none, ''),
    ...providerGroups(choice, localModels),
  );
  select.value = choice ? choiceValue(choice) : '';
}

/**
 * Every provider's models as option groups, valued by `choiceValue`; see
 * `providerChoices`.
 */
export function providerGroups(
  choice: AiChoice | null,
  localModels: readonly string[],
): HTMLOptGroupElement[] {
  return providerChoices(choice, localModels).map(({ label, models }) =>
    el('optgroup', { label }, ...models.map((m) => option(m.text, m.value))),
  );
}

/**
 * Every provider's models, by provider, valued by `choiceValue`. A model
 * typed in elsewhere, or no longer on the local server, still shows under
 * its own name when it is `choice`. A provider without models is left out.
 */
export function providerChoices(
  choice: AiChoice | null,
  localModels: readonly string[],
): { label: string; models: { value: string; text: string }[] }[] {
  return PROVIDERS.flatMap((provider) => {
    const models =
      provider.id === 'local'
        ? localModels.map((id) => ({ id, label: id }))
        : provider.models.map((m) => ({ id: m.id, label: m.label }));
    if (
      choice?.provider === provider.id &&
      !models.some((m) => m.id === choice.model)
    )
      models.push({ id: choice.model, label: choice.model });
    if (models.length === 0) return [];
    return {
      label: provider.label,
      models: models.map((m) => ({
        value: choiceValue({ provider: provider.id, model: m.id }),
        text: m.label,
      })),
    };
  });
}

/**
 * Who the assistant starts with for a project's model: Claude models on
 * the user's own Claude sign-in, as before any provider could answer;
 * other providers with their key or local server. Undefined for Claude
 * Code's default.
 */
export function assistantChoiceOf(
  choice: AiChoice | null,
): AssistantChoice | undefined {
  if (!choice) return undefined;
  return choice.provider === 'anthropic'
    ? { provider: 'claude', model: choice.model }
    : choice;
}

/**
 * A project's AI model field in the Projects view. A select commits once,
 * so it saves on change; a failed save shows the stored model again.
 */
export function projectAiField(
  project: Project,
  save: (ai: AiChoice | null) => Promise<unknown>,
  /** The models the local server listed. */
  localModels: readonly string[] = [],
): HTMLElement {
  const select = el('select', {
    id: `project-ai-${project.id}`,
    className: 'field project-ai-model',
  });
  select.dataset.focusKey = `${project.id}:ai`;
  fillChoices(select, 'Last one used', project.ai, localModels);
  select.addEventListener('change', () => {
    void save(choiceFrom(select.value)).catch(() => {
      fillChoices(select, 'Last one used', project.ai, localModels);
    });
  });
  return el(
    'div',
    { className: 'project-ai' },
    el('label', { htmlFor: select.id, textContent: 'AI model' }),
    select,
    el('span', {
      className: 'hint',
      textContent:
        'Mail and the assistant start with it here. In the assistant, Claude models use your Claude sign-in.',
    }),
  );
}
