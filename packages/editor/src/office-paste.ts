import type { EditorView } from '@tiptap/pm/view';
import { webUrl } from '@ariadne/contracts';
import { Parser } from 'htmlparser2';

const OFFICE =
  /docs-internal-guid-|google-docs-html|content=\s{0,8}["']?Microsoft Word|urn:schemas-microsoft-com:office|class\s{0,8}=\s{0,8}["']?Mso|mso-[a-z-]{1,48}:/i;
const BLOCKS = new Set([
  'p',
  'h1',
  'h2',
  'h3',
  'ul',
  'ol',
  'li',
  'table',
  'thead',
  'tbody',
  'tfoot',
  'tr',
  'td',
  'th',
  'br',
  'div',
]);
const DROP = new Set([
  'script',
  'style',
  'head',
  'xml',
  'iframe',
  'object',
  'svg',
  'template',
  'del',
]);
const LIMIT = 2 * 1024 * 1024;
type Attributes = Record<string, string>;

// A refused or empty fragment must not delete the selection.
export function pasteOfficeText(view: EditorView, data: DataTransfer | null) {
  if (!data || !OFFICE.test(data.getData('text/html').slice(0, LIMIT)))
    return false;
  const text = data.getData('text/plain');
  if (text) view.pasteText(text);
  return true;
}

// Parse off the page. Only tags we create reach ProseMirror, so no styles,
// resource loads, event handlers or app-specific data attributes can slip in.
export function officeHtml(html: string): string {
  if (!OFFICE.test(html.slice(0, LIMIT))) return html;
  if (html.length > LIMIT) return '';
  const root = document.createElement('div');
  const stack: (HTMLElement | null)[] = [root];
  let remaining = 30000;
  let cells = 0;

  function stop() {
    remaining = -1;
    parser.pause();
  }
  const parser = new Parser({
    onopentag(name, attrs) {
      if (stack.length > 64 || --remaining < 0) return stop();
      if ((name === 'td' || name === 'th') && ++cells > 4096) return stop();
      const parent = stack.at(-1);
      stack.push(parent ? open(parent, name, attrs) : null);
    },
    onclosetag() {
      stack.pop();
    },
    ontext(text) {
      if (--remaining < 0) return stop();
      stack.at(-1)?.append(text);
    },
  });
  parser.end(html);
  if (remaining < 0) return '';
  // Ragged rows get padded to a rectangle by the editor's table plugin.
  for (const table of root.querySelectorAll('table')) {
    const rows = table.querySelectorAll('tr');
    if (
      Array.from(rows).some((row) => row.children.length * rows.length > 4096)
    )
      return '';
  }
  for (const list of root.querySelectorAll('ul,ol')) normalizeList(list);
  for (const parent of new Set(
    Array.from(root.querySelectorAll('p[data-level]'), (p) => p.parentElement!),
  )) {
    wordLists(parent);
  }
  return root.innerHTML;
}

function open(
  parent: HTMLElement,
  name: string,
  attrs: Attributes,
): HTMLElement | null {
  const style = (attrs.style ?? '').slice(0, 4096).toLowerCase();
  const classes = attrs.class ?? '';
  if (discard(name, classes, style, attrs.href)) return null;
  if (/mso-list:\s{0,8}ignore/.test(style)) {
    const marker = parent.appendChild(document.createElement('span'));
    marker.dataset.marker = '';
    return marker;
  }
  if (name === 'input' && attrs.type === 'checkbox') {
    parent.append('checked' in attrs ? '☑' : '☐');
    return null;
  }
  let node = parent;
  const heading = /^MsoHeading([123])\b/i.exec(classes);
  if (heading) name = 'h' + heading[1];
  if (BLOCKS.has(name)) {
    node = parent.appendChild(document.createElement(name));
    blockAttributes(node, attrs, style);
  }
  if (name === 'a') {
    const href = webUrl(attrs.href);
    if (href) {
      const link = node.appendChild(document.createElement('a'));
      link.setAttribute('href', href);
      node = link;
    }
  }
  return marks(node, name, style, attrs);
}

function marks(
  node: HTMLElement,
  name: string,
  style: string,
  attrs: Attributes,
) {
  const weight = /font-weight:\s{0,8}(bold|normal|[1-9]00)/.exec(style)?.[1];
  const bold = weight
    ? weight === 'bold' || Number(weight) >= 600
    : name === 'strong' ||
      (name === 'b' && !attrs.id?.startsWith('docs-internal-guid-'));
  if (bold) node = node.appendChild(document.createElement('strong'));
  if (name === 'i' || name === 'em' || /font-style:\s{0,8}italic/.test(style))
    node = node.appendChild(document.createElement('em'));
  return node;
}

function blockAttributes(node: HTMLElement, attrs: Attributes, style: string) {
  if (node.localName === 'p') {
    const level = /mso-list:[^;]{0,80}\blevel([1-9])\b/.exec(style)?.[1];
    if (level || /MsoListParagraph/i.test(attrs.class ?? ''))
      node.dataset.level = level ?? '1';
  }
  if (node.localName === 'ol' && /^\d{1,6}$/.test(attrs.start ?? ''))
    node.setAttribute('start', attrs.start!);
  if (node.localName === 'li') {
    const checked = attrs['aria-checked'] ?? attrs['data-checked'];
    if (checked === 'true' || checked === 'false')
      node.dataset.checked = checked;
  }
}

function checkbox(item: Element) {
  const walker = document.createTreeWalker(item, NodeFilter.SHOW_TEXT);
  let first = walker.nextNode();
  while (first && !first.nodeValue?.trim()) first = walker.nextNode();
  const match = /^\s{0,32}([☐☑☒✓✔□\uf0a8\uf0fe])\s{0,32}/.exec(
    first?.nodeValue ?? '',
  );
  if (!match || !first) return undefined;
  first.nodeValue = first.nodeValue!.slice(match[0].length);
  return !'☐□\uf0a8'.includes(match[1]!);
}

function task(item: Element, checked: boolean) {
  item.setAttribute('data-type', 'taskItem');
  item.setAttribute('data-checked', String(checked));
}

function normalizeList(list: Element) {
  let previous: Element | undefined;
  const items = [];
  for (const item of Array.from(list.children)) {
    // Docs puts a nested list beside the item it belongs to.
    if (item.localName === 'ul' || item.localName === 'ol') {
      previous?.append(item);
    } else if (item.localName === 'li') {
      previous = item;
      const checked = checkbox(item);
      if (checked !== undefined)
        item.setAttribute('data-checked', String(checked));
      items.push(item);
    }
  }
  if (items.some((item) => item.hasAttribute('data-checked'))) {
    if (list.localName === 'ol') {
      const ul = document.createElement('ul');
      list.replaceWith(ul);
      ul.append(...Array.from(list.childNodes));
      list = ul;
    }
    list.setAttribute('data-type', 'taskList');
    for (const item of items)
      task(item, item.getAttribute('data-checked') === 'true');
  }
}

// Word uses consecutive paragraphs with a level and a disposable marker
// instead of list elements. Keep one open list per indentation level.
function wordLists(parent: HTMLElement) {
  const levels: {
    level: number;
    kind: string;
    list: HTMLElement;
    item: HTMLElement;
  }[] = [];
  for (const p of Array.from(parent.children)) {
    const level = Number(p.getAttribute('data-level'));
    if (!level) {
      levels.length = 0;
      continue;
    }
    const { checked, kind, start } = wordMarker(p);
    while (levels.length && levels.at(-1)!.level > level) levels.pop();
    const last = levels.at(-1);
    let list =
      last?.level === level && last.kind === kind ? last.list : undefined;
    if (last?.level === level) levels.pop();
    if (!list) {
      list = newWordList(kind, start);
      const outer = levels.at(-1);
      if (outer) outer.item.append(list);
      else p.before(list);
    }
    const item = list.appendChild(document.createElement('li'));
    if (checked !== undefined) task(item, checked);
    item.append(p);
    levels.push({ level, kind, list, item });
  }
}

function discard(
  name: string,
  classes: string,
  style: string,
  href: string | undefined,
) {
  return (
    DROP.has(name) ||
    /MsoComment|MsoAnnotation/i.test(classes) ||
    /mso-(?:element:\s{0,8}comment|comment-reference)/.test(style) ||
    href?.startsWith('#_msocom_')
  );
}

function wordMarker(p: Element) {
  p.removeAttribute('data-level');
  const marker = p.querySelector('[data-marker]');
  const checked = checkbox(marker ?? p);
  const label = marker?.textContent.trim() ?? '';
  marker?.remove();
  const kind =
    checked !== undefined
      ? 'task'
      : /^(?:\d{1,6}|[a-z]{1,6})[.)]/i.test(label)
        ? 'ol'
        : 'ul';
  const start = kind === 'ol' ? /^(\d{1,6})[.)]/.exec(label)?.[1] : undefined;
  return { checked, kind, start };
}

function newWordList(kind: string, start: string | undefined) {
  const list = document.createElement(kind === 'ol' ? 'ol' : 'ul');
  if (kind === 'task') list.dataset.type = 'taskList';
  if (start) list.setAttribute('start', start);
  return list;
}
