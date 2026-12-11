import {
  isArchived,
  type CloudHarness,
  type Project,
} from '@ariadne/contracts';
import type { AriadneBridge } from '../../ipc.ts';
import { el, keepingFocus } from '../dom.ts';
import { drawnState, holdRedraws } from '../hold-redraws.ts';
import { latestAnswer } from '../latest-answer.ts';

interface CloudRunsContext {
  api: Pick<AriadneBridge, 'call'>;
  connected(): boolean;
  onError(error: unknown): void;
}

export interface CloudRunsSetting {
  readonly element: HTMLElement;
  /** Loads the projects. */
  show(): void;
  /** Drops answers on their way. */
  hide(): void;
  setConnected(connected: boolean): void;
}

/** Each agent's tick, the field it is kept in and what it is called. */
const TICKS: {
  harness: CloudHarness;
  field: 'cloudRuns' | 'codexCloudRuns';
  name: string;
}[] = [
  { harness: 'claude', field: 'cloudRuns', name: 'Claude Code' },
  { harness: 'codex', field: 'codexCloudRuns', name: 'Codex' },
];

/** A pending switch's key: the project and the agent. */
const pendingKey = (id: string, harness: CloudHarness) => `${id}:${harness}`;

/** The projects with the switches sent and not answered yet drawn over them. */
export function withCloudPending(
  projects: readonly Project[],
  pending: ReadonlyMap<string, boolean>,
): { id: string; name: string; on: Record<CloudHarness, boolean> }[] {
  return projects.map((project) => ({
    id: project.id,
    name: project.name,
    on: {
      claude:
        pending.get(pendingKey(project.id, 'claude')) ?? project.cloudRuns,
      codex:
        pending.get(pendingKey(project.id, 'codex')) ?? project.codexCloudRuns,
    },
  }));
}

/**
 * Settings › Agents › Cloud runs: which projects may send Claude Code runs
 * to claude.ai and Codex runs to Codex Cloud, each agent's on its own. A
 * project asks the first time; here the user can change that answer
 * either way.
 */
export function createCloudRunsSetting(
  context: CloudRunsContext,
): CloudRunsSetting {
  const list = el('ul', { className: 'cloud-runs-list' });
  const empty = el('p', {
    className: 'settings-intro',
    textContent: 'No projects yet.',
    hidden: true,
  });
  const element = el(
    'div',
    { className: 'settings-fields' },
    el('h3', {
      className: 'settings-subhead',
      id: 'cloud-runs',
      textContent: 'Cloud runs',
    }),
    el('p', {
      className: 'settings-intro',
      textContent:
        'Ticked projects may send Claude Code runs to a session on claude.ai and Codex runs to a Codex Cloud thread, which keep going with this computer off. A cloud run’s prompt, the project’s GitHub repository and the run’s conversation go to Anthropic (Claude Code) or OpenAI (Codex) and are kept there; pages, tasks and mail stay here.',
    }),
    empty,
    list,
  );
  /** Every load and change asks anew, so an older answer never lands last. */
  const answers = latestAnswer();
  let last: readonly Project[] = [];
  const pending = new Map<string, boolean>();
  let drawn = drawnState();
  /** Whether the host is connected, as last heard. */
  let live = context.connected();
  const held = holdRedraws(list, () => draw());

  function load(): void {
    const mine = answers.ask();
    if (!context.connected()) return;
    context.api.call('projects.list').then(
      (projects) => {
        if (mine.stale()) return;
        last = projects.filter((project) => !isArchived(project));
        draw();
      },
      (error: unknown) => {
        if (!mine.stale()) context.onError(error);
      },
    );
  }

  function draw(): void {
    const rows = withCloudPending(last, pending);
    empty.hidden = rows.length > 0;
    if (held() || !drawn.changed({ rows, live })) return;
    keepingFocus(list, () => list.replaceChildren(...rows.map(row)));
  }

  function tick(
    project: ReturnType<typeof withCloudPending>[number],
    { harness, field, name }: (typeof TICKS)[number],
  ): HTMLElement {
    const key = pendingKey(project.id, harness);
    const box = el('input', {
      type: 'checkbox',
      checked: project.on[harness],
      disabled: !live,
    });
    box.setAttribute('aria-label', `${project.name}: ${name}`);
    box.dataset['focusKey'] = `cloud:${key}`;
    box.addEventListener('change', () => {
      const on = box.checked;
      pending.set(key, on);
      const mine = answers.ask();
      context.api.call('projects.update', { id: project.id, [field]: on }).then(
        (saved) => {
          if (pending.get(key) === on) pending.delete(key);
          last = last.map((p) => (p.id === saved.id ? saved : p));
          if (!mine.stale()) draw();
        },
        (error: unknown) => {
          if (pending.get(key) === on) pending.delete(key);
          context.onError(error);
          load();
        },
      );
    });
    return el('label', { className: 'setting-check' }, box, name);
  }

  function row(project: ReturnType<typeof withCloudPending>[number]) {
    return el(
      'li',
      { className: 'cloud-runs-project' },
      el('span', { className: 'cloud-runs-name', textContent: project.name }),
      ...TICKS.map((each) => tick(project, each)),
    );
  }

  return {
    element,
    show() {
      live = context.connected();
      load();
    },
    hide() {
      answers.drop();
    },
    setConnected(connected) {
      live = connected;
      drawn = drawnState();
      draw();
      if (connected) load();
      else answers.drop();
    },
  };
}
