// @vitest-environment happy-dom
import type { Task } from '@ariadne/contracts';
import { describe, expect, it } from 'vitest';
import type { Picker } from '../../picker/picker.ts';
import { blockChoices } from './task-blocks.ts';
import { LAYOUT_KEY } from '../tasks-context.ts';
import { setup, task } from '../tasks-test-setup.ts';

const PROJECT = '00000000-0000-4000-c000-000000000001';
const OTHER = '00000000-0000-4000-c000-000000000002';

/** The save system waits on the inventory; the menu is in another project. */
function game() {
  const inventory = { ...task('Inventory', 'doing', 0), projectId: PROJECT };
  const saves = { ...task('Save system', 'todo', 0), projectId: PROJECT };
  const music = { ...task('Music', 'todo', 1), projectId: PROJECT };
  const menu = { ...task('Menu', 'todo', 2), projectId: OTHER };
  return {
    inventory,
    saves,
    music,
    menu,
    all: [inventory, saves, music, menu],
  };
}

const marked = (row: Element) => row.querySelector('.task-blocked');

function pick(root: HTMLElement, name: string, value: string): void {
  const picker = root.querySelector<Picker>(`[aria-label="${name}"]`)!;
  picker.value = value;
  picker.dispatchEvent(new Event('change'));
}

describe('blocking links in the task view', () => {
  it('links a blocker from the open task and marks the blocked task until the blocker is done', async () => {
    const { inventory, saves, all } = game();
    const t = setup(all);
    await t.view.show(saves.id);
    const section = t.root.querySelector<HTMLElement>('.task-blocks')!;
    expect(
      [...section.querySelectorAll('h3')].map((h) => h.textContent),
    ).toEqual(['Blocked by', 'Blocks']);

    pick(t.root, `Add a task that blocks ${saves.key}`, inventory.id);
    await t.settle();
    expect(t.calls.at(-1)).toEqual({
      method: 'tasks.setBlock',
      params: { blockerId: inventory.id, blockedId: saves.id, blocks: true },
    });
    const rows = section.querySelectorAll('[data-side="blockedBy"] li');
    expect([...rows].map((li) => li.textContent)).toEqual([
      `${inventory.key}InventoryDoing`,
    ]);

    // Back in the list and on the board, the save system shows Blocked.
    t.root.querySelector<HTMLButtonElement>('.task-back')!.click();
    const mark = marked(t.rowOf('Save system'))!;
    expect(mark.textContent).toContain(`Blocked by ${inventory.key} Inventory`);
    expect(marked(t.rowOf('Inventory'))).toBeNull();
    t.root.querySelector<HTMLButtonElement>('[data-layout="board"]')!.click();
    expect(marked(t.cardOf('Save system'))).not.toBeNull();

    // Once the inventory is done, nothing blocks it any more.
    t.setTasks([
      { ...inventory, status: 'done' },
      { ...saves, blockedBy: [inventory.id] },
      ...all.slice(2),
    ]);
    t.emit({
      type: 'event',
      event: 'tasks.changed',
      data: { version: 1, trash: false },
    });
    await new Promise((resolve) => setTimeout(resolve, 150));
    await t.settle();
    expect(marked(t.cardOf('Save system'))).toBeNull();
  });

  it('lists what the open task blocks, opens one and takes a link off', async () => {
    const { inventory, saves, music, all } = game();
    const t = setup([
      inventory,
      { ...saves, blockedBy: [inventory.id] },
      { ...music, blockedBy: [inventory.id] },
      all[3]!,
    ]);
    await t.view.show(inventory.id);
    const blocks = () =>
      [
        ...t.root.querySelectorAll('[data-side="blocks"] li .task-blocks-open'),
      ].map((b) => b.textContent);
    expect(blocks()).toEqual([`${saves.key}Save system`, `${music.key}Music`]);

    t.root
      .querySelector<HTMLButtonElement>(
        `[aria-label="Remove ${music.key} from what ${inventory.key} blocks"]`,
      )!
      .click();
    await t.settle();
    expect(t.calls.at(-1)).toEqual({
      method: 'tasks.setBlock',
      params: { blockerId: inventory.id, blockedId: music.id, blocks: false },
    });
    expect(blocks()).toEqual([`${saves.key}Save system`]);

    t.root
      .querySelector<HTMLButtonElement>(
        '[data-side="blocks"] .task-blocks-open',
      )!
      .click();
    await t.settle();
    expect(
      t.root.querySelector<HTMLTextAreaElement>('.task-detail-title')!.value,
    ).toBe('Save system');
  });

  it('keeps the newer of two answers about the same task', async () => {
    const { inventory, saves, music, all } = game();
    const t = setup(all);
    await t.view.show(saves.id);
    const call = t.api.call;
    const held: (() => void)[] = [];
    // The first answer lands last.
    t.api.call = async (method: string, params?: unknown) => {
      const answer = await call(method, params);
      if (method !== 'tasks.setBlock') return answer;
      await new Promise<void>((resolve) => held.push(resolve));
      return answer;
    };
    pick(t.root, `Add a task that blocks ${saves.key}`, inventory.id);
    pick(t.root, `Add a task that blocks ${saves.key}`, music.id);
    await t.settle();
    expect(held).toHaveLength(2);
    held[1]!();
    await t.settle();
    held[0]!();
    await t.settle();
    expect(
      [
        ...t.root.querySelectorAll(
          '[data-side="blockedBy"] li .task-blocks-open',
        ),
      ].map((b) => b.textContent),
    ).toEqual([`${inventory.key}Inventory`, `${music.key}Music`]);
  });

  it('marks blocked tasks in the table, beside the key', async () => {
    const { inventory, saves } = game();
    const t = setup(
      [inventory, { ...saves, blockedBy: [inventory.id] }],
      new Map([[LAYOUT_KEY, 'table']]),
    );
    await t.view.show();
    const keyCells = [
      ...t.root.querySelectorAll('.task-table [data-column="key"]'),
    ].filter((cell) => cell.closest('tbody'));
    // Board order: to do before doing.
    expect(keyCells.map((cell) => cell.textContent)).toEqual([
      `${saves.key}BlockedBlocked by ${inventory.key} Inventory`,
      inventory.key,
    ]);
  });
});

describe('blockChoices', () => {
  it('offers the other tasks of the project and greys out a loop', () => {
    const { inventory, saves, music, menu } = game();
    const tasks: Task[] = [
      inventory,
      { ...saves, blockedBy: [inventory.id] },
      music,
      menu,
    ];
    expect(blockChoices(tasks, inventory, 'blockedBy')).toEqual([
      {
        value: saves.id,
        text: `${saves.key} Save system (${inventory.key} blocks ${saves.key} already.)`,
        disabled: true,
      },
      { value: music.id, text: `${music.key} Music` },
    ]);
    // Save system is already blocked by the inventory: not offered again.
    expect(blockChoices(tasks, inventory, 'blocks')).toEqual([
      { value: music.id, text: `${music.key} Music` },
    ]);
  });
});
