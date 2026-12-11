import {
  AiChoice,
  CLAUDE_MODELS,
  PROVIDERS,
  type RunModel,
  type Project,
  type ProviderId,
} from '@ariadne/contracts';
import { modelVia, nameOf } from './connection-names.ts';
import type { PickerChoice } from './picker/choices.ts';

/**
 * A project's AI model, as the assistant and Mail start with it: the
 * provider and model in one select value, and following the chosen project
 * as the user switches.
 */

/** What the assistant follows: the chosen project and its model. */
export interface ProjectAi {
  /**
   * Changes when the user picks another project or changes its model or
   * identity.
   */
  key: string;
  /** The chosen project; undefined for none. */
  project: Project | undefined;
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
  const project = projects.find((p) => p.id === selected);
  const choice = project?.ai ?? null;
  return {
    key: `${selected ?? ''}|${choice ? choiceValue(choice) : ''}|${project?.identityId ?? ''}`,
    project,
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
 * Every provider's models, each under its connection's name and showing its
 * route once picked, valued by `choiceValue`: the models Claude Code lists
 * (`claudeModels`, the current family until it has), then the local
 * server's. A model typed in elsewhere, no longer listed or no longer on
 * the local server still shows under its own name when it is `choice`. A
 * provider without models is left out.
 */
export function modelChoices(
  choice: AiChoice | null,
  localModels: readonly string[],
  claudeModels: readonly RunModel[] = CLAUDE_MODELS,
): PickerChoice[] {
  return PROVIDERS.flatMap(({ id }) => {
    const listed =
      id === 'local'
        ? localModels.map((model) => ({ id: model, label: model }))
        : [...claudeModels];
    if (choice?.provider === id && !listed.some((m) => m.id === choice.model))
      listed.push({ id: choice.model, label: knownLabel(choice.model) });
    return listed.map((m) => ({
      value: choiceValue({ provider: id, model: m.id }),
      text: m.label,
      group: nameOf(id),
      shown: modelVia(m.label, id),
    }));
  });
}

/** A Claude model's name when it is one of the current family, else its id. */
export function knownLabel(model: string): string {
  return CLAUDE_MODELS.find((m) => m.id === model)?.label ?? model;
}
