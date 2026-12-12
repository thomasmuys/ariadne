import { COPY_PAGE_SIZE, CopyDays, type WorkingCopy } from '@ariadne/contracts';
import { button, el } from '../dom.ts';
import { latestAnswer } from '../latest-answer.ts';
import type { SettingsContext } from '../settings/settings-section.ts';
import { copySummary, createRemoval } from './copy-controls.ts';

function retention(context: SettingsContext) {
  const input = el('input', {
    className: 'field copy-days',
    id: 'copy-days',
    inputMode: 'numeric',
    disabled: true,
  });
  const save = el('button', {
    type: 'submit',
    textContent: 'Save',
    disabled: true,
  });
  const status = el('p', { className: 'settings-intro' });
  status.setAttribute('role', 'status');
  const element = el(
    'form',
    { className: 'settings-field' },
    el('label', {
      htmlFor: input.id,
      textContent: 'Remove merged copies after',
    }),
    input,
    'days',
    save,
    status,
  );
  const writes = latestAnswer();
  const reads = latestAnswer();
  let editing = false;
  function show(days: number) {
    if (!editing) input.value = String(days);
    input.disabled = false;
    status.textContent = days
      ? `Clean merged copies are removed ${days} ${days === 1 ? 'day' : 'days'} after the run ends. Set 0 to turn off.`
      : 'Off. Set 1 to 3650 days to clean up merged copies automatically.';
  }
  input.addEventListener('input', () => {
    editing = true;
    save.disabled = false;
  });
  element.addEventListener('submit', (event) => {
    event.preventDefault();
    const days = CopyDays.safeParse(Number(input.value));
    if (!days.success || !/^\d{1,4}$/.test(input.value)) {
      status.textContent = 'Enter a whole number from 0 to 3650.';
      input.focus();
      return;
    }
    reads.drop();
    const mine = writes.ask();
    save.disabled = true;
    save.textContent = 'Saving…';
    editing = false;
    context.api
      .call('runs.setCopyDays', { days: days.data })
      .then(
        (result) => {
          if (!mine.stale()) show(result.days);
        },
        (error: unknown) => {
          if (mine.stale()) return;
          editing = true;
          save.disabled = false;
          context.onError(error);
        },
      )
      .finally(() => {
        if (!mine.stale()) save.textContent = 'Save';
      });
  });
  return {
    element,
    read() {
      const mine = reads.ask();
      return (days: number) => {
        if (!mine.stale()) show(days);
      };
    },
    changed(days: number) {
      reads.drop();
      writes.drop();
      save.textContent = 'Save';
      show(days);
    },
    reset() {
      reads.drop();
      writes.drop();
      editing = false;
      input.disabled = save.disabled = true;
      save.textContent = 'Save';
    },
  };
}

function copyRow(
  copy: WorkingCopy,
  removal: ReturnType<typeof createRemoval>,
  changed: () => void,
) {
  const box = el('input', { type: 'checkbox' });
  const title = el('strong');
  const branch = el('span', { className: 'copy-branch' });
  const summary = el('span', { className: 'hint' });
  const remove = button('Remove', () => removal.ask([copy], remove), {
    className: 'quiet small',
  });
  const element = el(
    'li',
    { className: 'copy-row' },
    el(
      'label',
      { className: 'setting-check' },
      box,
      el('span', {}, title, branch, summary),
    ),
    remove,
  );
  box.addEventListener('change', changed);
  function update(next: WorkingCopy) {
    copy = next;
    title.textContent = `${copy.title} · ${copy.project ?? 'No project'}`;
    branch.textContent = copy.branch;
    branch.title = copy.path;
    summary.textContent = copySummary(copy);
    remove.setAttribute('aria-label', 'Remove working copy of ' + copy.title);
    box.disabled = remove.disabled = copy.busy || copy.state === null;
    if (box.disabled) box.checked = false;
  }
  update(copy);
  return { element, update, selected: () => (box.checked ? [copy] : []) };
}

/** Keep the actual controls while run and project changes arrive. */
export function copySettings(context: SettingsContext) {
  const policy = retention(context);
  const list = el('ul', { className: 'copy-list' });
  const status = el('p', { className: 'settings-status' });
  status.setAttribute('role', 'status');
  const refresh = button('Refresh', load);
  const { syncRows, selected, clear } = copyRows(list, refresh, changed);
  const remove = button(
    'Remove selected',
    () => removal.ask(selected(), remove),
    { disabled: true },
  );
  const removal = createRemoval({
    api: context.api,
    onError: context.onError,
    finish() {
      refresh.focus();
      load();
    },
  });
  const previous = button('Previous', () => page(-1), { hidden: true });
  const next = button('Next', () => page(1), { hidden: true });
  const element = copySection(
    policy.element,
    [refresh, remove, previous, next],
    status,
    removal.element,
    list,
  );
  let offset = 0;
  let visible = false;
  const loads = latestAnswer(() => visible && context.connected());
  // Runs change often while agents work, and each check walks the disk.
  let timer: ReturnType<typeof setTimeout> | undefined;
  function later() {
    clearTimeout(timer);
    timer = setTimeout(load, 800);
  }

  function changed() {
    const count = selected().length;
    remove.disabled = !count;
    remove.textContent = count
      ? `Remove selected (${count})`
      : 'Remove selected';
  }

  function page(step: number) {
    offset = Math.max(0, offset + step * COPY_PAGE_SIZE);
    removal.close();
    refresh.focus();
    load();
  }

  function draw(copies: WorkingCopy[], more: boolean) {
    if (!copies.length && offset) return page(-1);
    syncRows(copies, removal);
    changed();
    next.hidden = !more;
    previous.hidden = !offset;
    status.textContent = !copies.length
      ? 'No working copies on this computer.'
      : offset || more
        ? `Showing ${offset + 1}–${offset + copies.length}`
        : '';
  }

  function load() {
    if (!visible || !context.connected() || removal.busy) return;
    const mine = loads.ask();
    const setDays = policy.read();
    status.textContent = 'Checking working copies…';
    context.api.call('runs.workingCopies', { offset }).then(
      ({ copies, more, days }) => {
        if (mine.stale()) return;
        setDays(days);
        draw(copies, more);
      },
      () => {
        if (!mine.stale())
          status.textContent =
            'Could not check working copies. Choose Refresh to try again.';
      },
    );
  }
  context.api.onHostEvent((event) => {
    if (!visible || !context.connected()) return;
    if (event.event === 'runs.copyDaysChanged') policy.changed(event.data.days);
    if (removal.busy) return;
    if (
      event.event === 'projects.changed' ||
      (event.event === 'runs.changed' && event.data.run.branch)
    )
      later();
  });

  function reset() {
    clearTimeout(timer);
    loads.drop();
    policy.reset();
    removal.close();
    clear();
    next.hidden = previous.hidden = true;
    changed();
  }
  return {
    element,
    show() {
      visible = true;
      refresh.disabled = !context.connected();
      if (context.connected()) load();
      else status.textContent = 'Reconnect to check working copies.';
    },
    hide() {
      visible = false;
      offset = 0;
      reset();
    },
    offline() {
      reset();
      refresh.disabled = true;
      status.textContent = 'Reconnect to check working copies.';
    },
  };
}

function copySection(
  policy: HTMLElement,
  actions: HTMLElement[],
  ...content: HTMLElement[]
) {
  return el(
    'section',
    { id: 'working-copies', className: 'settings-fields' },
    el('h3', { className: 'settings-subhead', textContent: 'Working copies' }),
    policy,
    el('div', { className: 'settings-actions' }, ...actions),
    ...content,
  );
}

function copyRows(
  list: HTMLElement,
  refresh: HTMLElement,
  changed: () => void,
) {
  const rows = new Map<string, ReturnType<typeof copyRow>>();
  return {
    selected: () => [...rows.values()].flatMap((row) => row.selected()),
    clear() {
      list.replaceChildren();
      rows.clear();
    },
    syncRows(copies: WorkingCopy[], removal: ReturnType<typeof createRemoval>) {
      const ids = new Set(copies.map((copy) => copy.id));
      for (const [id, row] of rows) {
        if (ids.has(id)) continue;
        if (row.element.contains(document.activeElement)) refresh.focus();
        row.element.remove();
        rows.delete(id);
      }
      copies.forEach((copy, index) => {
        let row = rows.get(copy.id);
        if (!row) {
          row = copyRow(copy, removal, changed);
          rows.set(copy.id, row);
        } else row.update(copy);
        if (list.children[index] !== row.element)
          list.insertBefore(row.element, list.children[index] ?? null);
      });
    },
  };
}
