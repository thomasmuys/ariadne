// The benchmark's walk through input: search, finding files, typing,
// scrolling and changes from an agent, each against its budget in #651.
/* global document -- the functions handed to `evaluate` run in the app's window */
import { BUDGETS } from './report.mjs';
import {
  EDITOR,
  goHome,
  openPage,
  REPEATS,
  SLOW_MS,
  step,
  tasksLayout,
  times,
} from './steps.mjs';
import {
  keyTime,
  recordedKeys,
  recordKeys,
  scrollFrames,
  seenAt,
  shown,
  typing,
  watchFor,
} from './window.mjs';

const WORDS = ['harbour', 'lantern', 'glacier', 'orchard', 'compass'];
const SENTENCE = 'the quick brown fox jumps over the lazy dog ';

/** Types all of `word` but its last letter, then times that letter. */
async function lastLetter(window, word, measure) {
  await window.keyboard.type(word.slice(0, -1), { delay: 30 });
  await window.waitForTimeout(600);
  return measure(word.at(-1));
}

async function search({ window, report }) {
  let related = false;
  await step(report, 'search.words', 'search palette, words', async () => {
    const samples = await times(REPEATS, async (at) => {
      await window.keyboard.press('Control+k');
      const ms = await lastLetter(window, WORDS[at], (key) =>
        keyTime(window, { key, selector: '#palette-results' }),
      );
      await window.waitForTimeout(1500);
      related ||= await window.evaluate(
        () => !!document.querySelector('#palette-results [data-related]'),
      );
      await window.keyboard.press('Escape');
      return ms;
    });
    report.time(
      'search.words',
      'search palette: word results after a keystroke',
      samples,
      BUDGETS.searchWords,
    );
  });
  if (!related) {
    report.skip(
      'search.meaning',
      'search palette: results by meaning',
      'search by meaning found nothing here (no model, or still indexing)',
    );
    return;
  }
  await step(report, 'search.meaning', 'search palette, meaning', async () => {
    const samples = await times(REPEATS, async (at) => {
      await window.keyboard.press('Control+k');
      const ms = await lastLetter(window, WORDS[at], (key) =>
        keyTime(window, {
          key,
          selector: '#palette-results',
          until: '#palette-results [data-related]',
        }),
      );
      await window.keyboard.press('Escape');
      return ms;
    });
    report.time(
      'search.meaning',
      'search palette: results by meaning',
      samples,
      BUDGETS.searchMeaning,
    );
  });
}

async function openFilesProject(window, project) {
  await window.click(`#rail-projects [aria-label="${project}"]`);
  await window.click('#open-project-home');
  await shown(window, '#project-home .file-roots .file-item');
}

async function findFiles({ window, report }, seeded) {
  if (seeded.folderFileNames.length === 0) {
    report.skip('files.find', 'find a file by name', 'no linked folders');
    return;
  }
  await step(report, 'files.find', 'find a file by name', async () => {
    await openFilesProject(window, seeded.titles.filesProject);
    const names = seeded.folderFileNames;
    const samples = await times(REPEATS, async (at) => {
      const name = names[at % names.length];
      await window.fill('#project-home .file-search', '');
      await window.waitForTimeout(500);
      await window.focus('#project-home .file-search');
      return keyTime(window, {
        text: name,
        selector: '#project-home .file-results',
        includes: name,
      });
    });
    report.time(
      'files.find',
      `find a file by name among ${seeded.sizes.folderFiles[0]} files`,
      samples,
      BUDGETS.findFile,
    );
  });
  await window.click('#all-projects');
}

async function typingIn(report, id, name, prepare) {
  await step(report, id, name, async () => {
    const window = await prepare();
    report.frames(id, name, await typing(window, SENTENCE), BUDGETS.typing);
  });
}

async function typingTour({ window, report }, seeded) {
  const atEnd = async (title) => {
    await openPage(window, title);
    await window.click(EDITOR);
    await window.keyboard.press('Control+End');
    return window;
  };
  await typingIn(report, 'typing.page', 'typing in a page', () =>
    atEnd(seeded.pageTitles[1]),
  );
  await typingIn(
    report,
    'typing.longPage',
    `typing in the page of ${seeded.sizes.longPageParagraphs} paragraphs`,
    () => atEnd(seeded.titles.longPage),
  );
  await typingIn(
    report,
    'typing.task',
    'typing a task title in the task list',
    async () => {
      await tasksLayout(window, 'list', '#tasks li.task');
      await window.click('#tasks li.task textarea.task-title');
      await window.keyboard.press('End');
      return window;
    },
  );
  await window.keyboard.press('Escape');
  await typingIn(
    report,
    'typing.palette',
    'typing in the search palette',
    async () => {
      await window.keyboard.press('Control+k');
      return window;
    },
  );
  await window.keyboard.press('Escape');
}

/** Opens a view, then times a flick down what `scroll` names. */
async function scrolls({ window, report }, id, name, open, scroll) {
  await step(report, id, `scroll ${name}`, async () => {
    await open();
    report.frames(
      id,
      `scroll ${name}`,
      await scrollFrames(window, scroll),
      BUDGETS.scrolling,
    );
  });
}

async function scrolling(context, seeded) {
  const { window } = context;
  const view = (row, ready) => async () => {
    await goHome(window);
    await window.click(row);
    await shown(window, ready);
  };
  const layout = (name, ready) => () => tasksLayout(window, name, ready);
  await scrolls(
    context,
    'scroll.pageTree',
    'the page tree',
    async () => {},
    '#page-tree',
  );
  await scrolls(
    context,
    'scroll.tasks.list',
    'the task list',
    layout('list', '#tasks li.task'),
    '#tasks li.task',
  );
  await scrolls(
    context,
    'scroll.tasks.table',
    'the task table',
    layout('table', '#tasks .task-table tbody tr'),
    '#tasks .task-table tbody tr',
  );
  await scrolls(
    context,
    'scroll.tasks.board',
    'a board column',
    layout('board', '#tasks .task-card'),
    '#tasks .task-card',
  );
  await scrolls(
    context,
    'scroll.runs',
    'the run list',
    view('#open-runs', '#runs .runs-item'),
    '#runs .runs-item',
  );
  await scrolls(
    context,
    'scroll.run',
    'the long run',
    async () => {
      await window.click('#runs .runs-list li:first-child .runs-item');
      await shown(window, '#runs .run-result', SLOW_MS);
    },
    '#runs .run-event',
  );
  await scrolls(
    context,
    'scroll.chat',
    'the conversation list',
    view('#open-chat', '#chat .chat-item'),
    '#chat .chat-item',
  );
  await scrolls(
    context,
    'scroll.mail',
    'the inbox',
    view('#open-mail', '#mail .mail-item'),
    '#mail .mail-item',
  );
  await scrolls(
    context,
    'scroll.longPage',
    `the page of ${seeded.sizes.longPageParagraphs} paragraphs`,
    async () => {
      // From another page: typing may have left the long one open.
      await openPage(window, seeded.pageTitles[4]);
      await openPage(window, seeded.titles.longPage);
    },
    `${EDITOR} p`,
  );
}

/** Times a change made from the agent's connection until the window shows it. */
async function changeTime(window, watch, change) {
  await watchFor(window, watch);
  const sent = Date.now();
  await change();
  return (await seenAt(window)) - sent;
}

async function agentChanges({ window, report, agent }, seeded) {
  await step(report, 'agent.page', 'a page renamed by an agent', async () => {
    await openPage(window, seeded.pageTitles[2]);
    const page = (await agent.call('pages.list')).find(
      (p) => p.title === seeded.pageTitles[2],
    );
    const samples = await times(REPEATS, (at) => {
      const title = `${seeded.pageTitles[2]} renamed ${at}`;
      return changeTime(
        window,
        { selector: '#page-tree [role="treeitem"]', includes: title },
        () => agent.call('pages.rename', { id: page.id, title }),
      );
    });
    report.time(
      'agent.page',
      'a page an agent renamed, shown in the tree',
      samples,
      BUDGETS.agentChange,
    );
  });
  await step(report, 'agent.task', 'a task moved by an agent', async () => {
    await tasksLayout(window, 'list', '#tasks li.task');
    // Moved tasks go to the top, which scrolling earlier left out of view.
    await scrollFrames(window, '#tasks li.task', 0);
    const done = (await agent.call('tasks.list')).filter(
      (t) => t.status === 'done' && !t.parentId,
    );
    const samples = await times(REPEATS, (at) => {
      const task = done[at];
      return changeTime(
        window,
        {
          selector: '#tasks .task-status li.task .task-key',
          text: task.key,
        },
        () =>
          agent.call('tasks.move', { id: task.id, status: 'todo', index: 0 }),
      );
    });
    report.time(
      'agent.task',
      'a task an agent moved, shown in the task list',
      samples,
      BUDGETS.agentChange,
    );
  });
  await step(
    report,
    'typing.whileAgent',
    'typing while an agent moves tasks',
    async () => {
      await openPage(window, seeded.pageTitles[3]);
      await window.click(EDITOR);
      await window.keyboard.press('Control+End');
      const tasks = (await agent.call('tasks.list'))
        .filter((t) => !t.parentId)
        .slice(0, 40);
      await recordKeys(window);
      let typed = false;
      const typingDone = window.keyboard
        .type(SENTENCE, { delay: 40 })
        .then(() => (typed = true));
      for (let at = 0; !typed; at++) {
        const task = tasks[at % tasks.length];
        await agent.call('tasks.move', {
          id: task.id,
          status: ['todo', 'doing', 'done'][at % 3],
          index: 0,
        });
        await window.waitForTimeout(100);
      }
      await typingDone;
      report.frames(
        'typing.whileAgent',
        'typing in a page while an agent moves tasks',
        await recordedKeys(window),
        BUDGETS.typing,
      );
    },
  );
}

/** Search, files, typing, scrolling and agents' changes. */
export async function inputTour(context, seeded) {
  await search(context);
  await findFiles(context, seeded);
  await typingTour(context, seeded);
  await scrolling(context, seeded);
  await agentChanges(context, seeded);
}
