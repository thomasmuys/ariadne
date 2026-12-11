import {
  MAX_MODEL_LABEL_CHARS,
  MAX_RUN_MODELS,
  ModelId,
  type RunModel,
} from '@ariadne/contracts';
import { LineRpcError, type LineRpc } from '../line-rpc.ts';
import { holdConfig, METHOD_NOT_FOUND, record } from './acp-protocol.ts';

// The models an ACP agent lists when it opens a session, and the one it
// uses. Copilot CLI (1.0.124) answers `session/new` with both forms:
// `models` (`availableModels` of `{ modelId, name }`, `currentModelId`) and
// a `model` config option (`options` of `{ value, name }`, `currentValue`).
// Gemini CLI (0.73) lists only `models`, and switches with
// `session/set_model`.
// What the agent sends comes from another program, so each field is checked.

/** The config option an agent's model is set through. */
const MODEL_CONFIG = 'model';

/** The `model` config option in a list of them, if listed. */
function modelOption(configOptions: unknown): Record<string, unknown> {
  const listed = Array.isArray(configOptions) ? configOptions.map(record) : [];
  return listed.find((option) => option['id'] === MODEL_CONFIG) ?? {};
}

/**
 * The models a session's answer lists, in the agent's order, as the
 * pickers show them; none when it lists none. Ids that are no model names
 * are left out.
 */
export function sessionModels(session: Record<string, unknown>): RunModel[] {
  const models = record(session['models']);
  const entries = Array.isArray(models['availableModels'])
    ? models['availableModels'].map((entry) => {
        const { modelId, name } = record(entry);
        return { id: modelId, name };
      })
    : (() => {
        const options = modelOption(session['configOptions'])['options'];
        return Array.isArray(options)
          ? options.map((entry) => {
              const { value, name } = record(entry);
              return { id: value, name };
            })
          : [];
      })();
  const listed: RunModel[] = [];
  for (const { id, name } of entries) {
    const parsed = ModelId.safeParse(id);
    if (!parsed.success || listed.some((model) => model.id === parsed.data))
      continue;
    listed.push({
      id: parsed.data,
      label:
        typeof name === 'string' && name.trim()
          ? name.trim().slice(0, MAX_MODEL_LABEL_CHARS)
          : parsed.data,
    });
    if (listed.length === MAX_RUN_MODELS) break;
  }
  return listed;
}

/**
 * The model a session says it uses, from `session/new` or a later answer
 * that lists its settings; undefined when it does not say.
 */
export function sessionModel(answer: Record<string, unknown>): unknown {
  const current = record(answer['models'])['currentModelId'];
  return current ?? modelOption(answer['configOptions'])['currentValue'];
}

/**
 * Switches the session to `model`, which the user picked from the list
 * the agent gave, through its `model` config option when `session` (what
 * opening it answered) lists one, as Copilot CLI's does, and otherwise
 * through ACP's `session/set_model`, as Gemini CLI (0.73) takes it. Answers
 * why it did not, in words, or undefined.
 */
export async function useModel(
  rpc: LineRpc,
  session: { id: string; answer: Record<string, unknown> },
  model: string,
): Promise<string | undefined> {
  const { id, answer } = session;
  if (Object.keys(modelOption(answer['configOptions'])).length > 0)
    return holdConfig(rpc, id, { [MODEL_CONFIG]: model });
  const listed = sessionModels(answer);
  if (!listed.some((offered) => offered.id === model))
    return 'it no longer offers that model';
  try {
    await rpc.request('session/set_model', { sessionId: id, modelId: model });
    return undefined;
  } catch (error) {
    if (error instanceof LineRpcError && error.code === METHOD_NOT_FOUND)
      return 'it cannot switch models';
    const why = error instanceof Error ? error.message : String(error);
    return `the switch failed (${why.slice(0, 200)})`;
  }
}
