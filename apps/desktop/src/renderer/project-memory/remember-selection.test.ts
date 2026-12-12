// @vitest-environment happy-dom
import { MAX_REMEMBER_CHARS } from '@ariadne/contracts';
import { describe, expect, it } from 'vitest';
import { rememberable } from './remember-selection.ts';

const GAME = 'game';

/** A chat with an answer, a question and text outside any project. */
function page(projectId = GAME): {
  answer: Text;
  other: Text;
  question: Text;
} {
  document.body.innerHTML = `
    <ol data-project-id="${projectId}">
      <li><div class="chat-text">Fix the jump</div></li>
      <li><div data-remember><p>Tests need xvfb-run on Linux.</p><p>Ship on Fridays.</p></div></li>
    </ol>
    <p>Outside</p>`;
  const texts = [...document.querySelectorAll('p, .chat-text')].map(
    (node) => node.firstChild as Text,
  );
  return { question: texts[0]!, answer: texts[1]!, other: texts[3]! };
}

function select(from: Text, start: number, to: Text, end: number): Selection {
  const range = document.createRange();
  range.setStart(from, start);
  range.setEnd(to, end);
  const selection = document.getSelection()!;
  selection.removeAllRanges();
  selection.addRange(range);
  return selection;
}

const live = (id: string) => id === GAME;

describe('Remember in project', () => {
  it('offers text selected in a project’s answer, on one line', () => {
    const { answer } = page();
    const second = document.querySelectorAll('[data-remember] p')[1]!
      .firstChild as Text;
    const found = rememberable(select(answer, 0, second, 4), live);
    expect(found).toMatchObject({ projectId: GAME });
    expect(found?.text).toBe('Tests need xvfb-run on Linux.Ship');
  });

  it('offers nothing outside an answer, in no project or one not in use', () => {
    const { answer, question, other } = page();
    expect(
      rememberable(select(question, 0, question, 3), live),
    ).toBeUndefined();
    expect(rememberable(select(answer, 0, other, 3), live)).toBeUndefined();
    expect(rememberable(document.getSelection(), () => false)).toBeUndefined();
    const empty = select(answer, 2, answer, 2);
    expect(rememberable(empty, live)).toBeUndefined();
    const none = page('');
    expect(
      rememberable(select(none.answer, 0, none.answer, 4), live),
    ).toBeUndefined();
  });

  it('cuts a long selection to what one remember saves', () => {
    document.body.innerHTML = `<div data-project-id="${GAME}"><p data-remember>${'word '.repeat(1000)}</p></div>`;
    const text = document.querySelector('p')!.firstChild as Text;
    const found = rememberable(select(text, 0, text, 5000), live);
    expect([...found!.text]).toHaveLength(MAX_REMEMBER_CHARS);
  });

  it('offers nothing across two answers, or in a view out of sight', () => {
    document.body.innerHTML = `
      <section><ol data-project-id="${GAME}">
        <li><p data-remember>First answer</p><button>Retry</button></li>
        <li><p data-remember>Second answer</p></li>
      </ol></section>`;
    const [first, second] = [...document.querySelectorAll('p')].map(
      (p) => p.firstChild as Text,
    );
    expect(rememberable(select(first!, 0, second!, 6), live)).toBeUndefined();
    expect(rememberable(select(first!, 0, first!, 5), live)).toBeDefined();
    document.querySelector('section')!.hidden = true;
    expect(rememberable(select(first!, 0, first!, 5), live)).toBeUndefined();
  });
});
