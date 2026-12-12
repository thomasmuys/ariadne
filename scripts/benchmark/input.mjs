// The benchmark's walk through input: search, finding files, typing,
// scrolling and changes from an agent, each against its budget in #651.
/* global document -- the functions handed to `evaluate` run in the app's window */
import { BUDGETS } from './report.mjs';
import {
  EDITOR,
  goHome,
  openPage,
  openPalette,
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
/**
 * The same words with one typo each, ending on a letter no exact word
 * matches, so search goes on to near words (#851).
 */
const TYPOS = ['harbuor', 'lanturn', 'glacoer', 'orchsrd', 'compsas'];
const SENTENCE = 'the quick brown fox jumps over the lazy dog ';
/** Tasks the agent moves, one by one, while the user types in a page. */
const AGENT_MOVES = 100;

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
      await openPalette(window);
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
  await step(report, 'search.events', 'search palette, events', async () => {
    const samples = await times(REPEATS, async (at) => {
      await openPalette(window);
      const ms = await keyTime(window, {
        text: `event: ${WORDS[at]}`,
        selector: '#palette-results',
        until: '#palette-results [data-kind="event"]',
        includes: `${WORDS[at]} review`,
      });
      await window.keyboard.press('Escape');
      return ms;
    });
    report.time(
      'search.events',
      'search palette: event results among 5,000 events',
      samples,
      BUDGETS.searchWords,
    );
  });
  await step(report, 'search.typos', 'search palette, a typo', async () => {
    const samples = await times(REPEATS, async (at) => {
      await openPalette(window);
      const ms = await lastLetter(window, TYPOS[at], (key) =>
        keyTime(window, { key, selector: '#palette-results' }),
      );
      await window.keyboard.press('Escape');
      return ms;
    });
    report.time(
      'search.typos',
      'search palette: results for a word with a typo after a keystroke',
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
      await openPalette(window);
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
      await openPalette(window);
      return window;
    },
  );
  await window.keyboard.press('Escape');
}

/** Opens each view, then times a flick down the list `scroll` names. */
async function scrolls({ window, report }, lists) {
  for (const { id, name, open, scroll } of lists) {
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
}

async function scrolling(context, seeded) {
  const { window } = context;
  const view = (row, ready) => async () => {
    await goHome(window);
    await window.click(row);
    await shown(window, ready);
  };
  const layout = (name, ready) => () => tasksLayout(window, name, ready);
  const table = '#tasks .task-db-table tbody tr[data-id]';
  await scrolls(context, [
    {
      id: 'scroll.pageTree',
      name: 'the page tree',
      open: async () => {},
      scroll: '#page-tree',
    },
    {
      id: 'scroll.tasks.list',
      name: 'the task list',
      open: layout('list', '#tasks li.task'),
      scroll: '#tasks li.task',
    },
    {
      id: 'scroll.tasks.table',
      name: 'the task table',
      open: layout('table', table),
      scroll: table,
    },
    {
      id: 'scroll.tasks.board',
      name: 'a board column',
      open: layout('board', '#tasks .task-card'),
      scroll: '#tasks .task-card',
    },
    {
      id: 'scroll.runs',
      name: 'the run list',
      open: view('#open-runs', '#runs .runs-item'),
      scroll: '#runs .runs-item',
    },
    {
      id: 'scroll.run',
      name: 'the long run',
      open: async () => {
        // The run list draws only the rows in view: back to its top first.
        await window.evaluate(() => {
          document.querySelector('#runs .runs-groups').scrollTop = 0;
        });
        await shown(window, '#runs .runs-list li:first-child .runs-item');
        await window.click('#runs .runs-list li:first-child .runs-item');
        await shown(window, '#runs .run-result', SLOW_MS);
      },
      scroll: '#runs .run-event',
    },
    {
      id: 'scroll.chat',
      name: 'the conversation list',
      open: view('#open-chat', '#chat .chat-item'),
      scroll: '#chat .chat-item',
    },
    {
      id: 'scroll.mail',
      name: 'the inbox',
      open: view('#open-mail', '#mail .mail-item'),
      scroll: '#mail .mail-item',
    },
    {
      id: 'scroll.longPage',
      name: `the page of ${seeded.sizes.longPageParagraphs} paragraphs`,
      open: async () => {
        // From another page: typing may have left the long one open.
        await openPage(window, seeded.pageTitles[4]);
        await openPage(window, seeded.titles.longPage);
      },
      scroll: `${EDITOR} p`,
    },
  ]);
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
          // Only To do: a done task may be on screen before the move.
          selector: '#tasks .task-status:has(#tasks-todo) li.task .task-key',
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
      // Keeps typing until the agent has made all its moves (#703).
      let moving = true;
      const typingDone = (async () => {
        while (moving) await window.keyboard.type(SENTENCE, { delay: 40 });
      })();
      for (let at = 0; at < AGENT_MOVES; at++) {
        const task = tasks[at % tasks.length];
        await agent.call('tasks.move', {
          id: task.id,
          status: ['todo', 'doing', 'done'][at % 3],
          index: 0,
        });
        await window.waitForTimeout(100);
      }
      moving = false;
      await typingDone;
      report.frames(
        'typing.whileAgent',
        `typing in a page while an agent moves ${AGENT_MOVES} tasks`,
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
