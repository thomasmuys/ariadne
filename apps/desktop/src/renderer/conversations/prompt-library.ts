import type { AssistantPrompt, RpcParams } from '@ariadne/contracts';
import type { AriadneBridge } from '../../ipc.ts';
import { errorText } from '../error-text.ts';
import { latestAnswer } from '../latest-answer.ts';
import type { ShowNotice } from '../notice.ts';
import type { PickerChoice } from '../picker/choices.ts';

type Api = Pick<AriadneBridge, 'call' | 'onHostEvent'>;
type Change = RpcParams<'assistantPrompts.change'>;
const libraries = new WeakMap<Api, PromptLibrary>();

/** One list per window, shared by Settings, both question boxes and Ctrl+K. */
export function promptLibrary(api: Api): PromptLibrary {
  let library = libraries.get(api);
  if (!library) {
    library = new PromptLibrary(api);
    libraries.set(api, library);
  }
  return library;
}

export class PromptLibrary {
  readonly #api: Api;
  readonly #loads = latestAnswer();
  readonly #listeners = new Set<() => void>();
  #online = false;
  items: readonly AssistantPrompt[] = [];
  status = 'Connecting…';
  showNotice?: ShowNotice;
  failed = false;
  models: () => readonly PickerChoice[] = () => [];

  constructor(api: Api) {
    this.#api = api;
    api.onHostEvent((event) => {
      if (event.event === 'assistantPrompts.changed' && this.#online) {
        this.#loads.drop();
        this.#show(event.data, '');
      }
    });
  }

  onChange(listener: () => void): void {
    this.#listeners.add(listener);
  }

  #show(
    items: readonly AssistantPrompt[],
    status: string,
    failed = false,
  ): void {
    this.failed = failed;
    this.items = items;
    this.status = status;
    for (const listener of this.#listeners) listener();
  }

  connect(online: boolean): void {
    this.#online = online;
    if (online) this.load();
    else {
      this.#loads.drop();
      this.#show(
        [],
        'Offline. Saved prompts will return when Ariadne reconnects.',
      );
    }
  }

  load(): void {
    if (!this.#online) return;
    const asked = this.#loads.ask();
    this.#show(this.items, 'Loading prompts…');
    void this.#api.call('assistantPrompts.list').then(
      (items) => {
        if (!asked.stale()) this.#show(items, '');
      },
      (error: unknown) => {
        if (!asked.stale()) this.#show([], errorText(error), true);
      },
    );
  }

  async change(change: Change): Promise<void> {
    if (!this.#online)
      throw new Error('Offline. Try again when Ariadne reconnects.');
    this.#loads.drop();
    // The host sends the new list to every window, this one included.
    try {
      await this.#api.call('assistantPrompts.change', change);
    } catch (error) {
      if (this.status) this.load();
      throw error;
    }
  }
}
