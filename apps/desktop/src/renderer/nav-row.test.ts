// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { drawNavRows, navRowTitle } from './nav-row.ts';

describe('drawNavRows', () => {
  it("puts an icon before each row's words and keeps its key", () => {
    document.body.innerHTML = `
      <nav>
        <button id="open-search" class="nav-row"><span>Search</span><kbd>Ctrl K</kbd></button>
        <button id="open-today" class="nav-row"><span>Today</span><kbd>Ctrl D</kbd><span class="nav-badge">3</span></button>
        <button id="open-tasks" class="nav-row">
          Tasks
        </button>
      </nav>`;
    drawNavRows(document);
    drawNavRows(document);
    const search = document.querySelector('#open-search')!;
    expect(search.querySelectorAll('.icon-glyph')).toHaveLength(1);
    expect(search.querySelector('.icon-glyph')?.getAttribute('data-icon')).toBe(
      'search',
    );
    expect(search.querySelector('.nav-label')?.textContent).toBe('Search');
    expect(search.querySelector('kbd')?.textContent).toBe('Ctrl K');
    // A count another module put in the row first stays, after the key.
    const today = document.querySelector('#open-today')!;
    expect(
      [...today.children].map(
        (child) => child.getAttribute('class') ?? child.tagName,
      ),
    ).toEqual(['icon-glyph', 'nav-label', 'KBD', 'nav-badge']);
    expect(today.querySelector('.nav-label')?.textContent).toBe('Today');
    const tasks = document.querySelector('#open-tasks')!;
    expect(tasks.querySelector('.icon-glyph')?.getAttribute('data-icon')).toBe(
      'tasks',
    );
    expect(tasks.textContent).toBe('Tasks');
    expect(tasks.querySelector('kbd')).toBeNull();
  });
});

describe('navRowTitle', () => {
  it('adds the key in brackets when there is one', () => {
    expect(navRowTitle('Search', 'Ctrl K')).toBe('Search (Ctrl K)');
    expect(navRowTitle('Tasks')).toBe('Tasks');
  });
});
