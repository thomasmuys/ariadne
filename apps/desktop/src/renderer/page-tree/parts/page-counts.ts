import type { Editor } from '@ariadne/editor';
import { el, uniqueId } from '../../dom.ts';

const words = new Intl.Segmenter('en', { granularity: 'word' });
const characters = new Intl.Segmenter('en', { granularity: 'grapheme' });

function pageCounts({ doc, selection }: Editor['state']): string {
  const { empty, from, to } = selection;
  // Separate words around embedded objects without counting them as text.
  const object = '\uFFFC';
  const text = doc.textBetween(
    empty ? 0 : from,
    empty ? doc.content.size : to,
    '\n',
    (node) => (node.type.name === 'hardBreak' ? '\n' : object),
  );
  let wordCount = 0;
  let characterCount = 0;
  for (const part of words.segment(text)) {
    if (part.isWordLike) wordCount++;
  }
  for (const part of characters.segment(text)) {
    if (part.segment !== object) characterCount++;
  }
  const minutes = Math.ceil(wordCount / 230);
  return [
    empty ? 'Page body' : 'Selection',
    `${wordCount.toLocaleString()} ${wordCount === 1 ? 'word' : 'words'} · ${characterCount.toLocaleString()} ${characterCount === 1 ? 'character' : 'characters'}`,
    `${minutes.toLocaleString()} min read`,
  ].join('\n');
}

/** No editor listeners or counting on the typing path while the menu is closed. */
export function showPageCounts(menu: HTMLElement, editor?: Editor) {
  if (!editor || editor.isDestroyed) return () => {};
  const note = el('div', {
    className: 'page-counts',
    id: uniqueId('page-counts'),
  });
  menu.append(note);
  menu.setAttribute('aria-describedby', note.id);
  let timer: ReturnType<typeof setTimeout> | undefined;
  function refresh() {
    if (editor && !editor.isDestroyed)
      note.textContent = pageCounts(editor.state);
  }
  function schedule() {
    clearTimeout(timer);
    timer = setTimeout(refresh, 200);
  }
  refresh();
  editor.on('update', schedule);
  editor.on('selectionUpdate', schedule);
  return () => {
    clearTimeout(timer);
    editor.off('update', schedule);
    editor.off('selectionUpdate', schedule);
    menu.removeAttribute('aria-describedby');
  };
}
