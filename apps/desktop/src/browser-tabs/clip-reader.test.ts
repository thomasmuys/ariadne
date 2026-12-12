// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import {
  CLIP_LIMITS,
  clipScript,
  readClip,
  type ClipLimits,
  type ClipText,
} from './clip-reader.ts';

afterEach(() => {
  window.getSelection()?.removeAllRanges();
  document.body.replaceChildren();
});

function page(html: string): void {
  document.body.innerHTML = html;
}

const article = (limits: ClipLimits = CLIP_LIMITS) =>
  readClip('article', limits).markdown;

/** Selects from the start of `from` to the end of `to`. */
function select(from: Node, to: Node = from): void {
  const range = document.createRange();
  range.setStartBefore(from);
  range.setEndAfter(to);
  const selection = window.getSelection()!;
  selection.removeAllRanges();
  selection.addRange(range);
}

describe('readClip, article', () => {
  it('turns headings, paragraphs, lists, quotes, code and rules into Markdown', () => {
    page(`
      <article>
        <h1>Maps</h1>
        <p>They <strong>fold</strong> and <em>tear</em>, see
          <a href="https://maps.example/a b(c)">the guide</a>.</p>
        <h4>Kinds</h4>
        <ul><li>Paper <ul><li>Folded</li></ul></li><li>Digital</li></ul>
        <ol><li>One</li><li>Two</li></ol>
        <blockquote><p>All maps lie.</p><p>Some help.</p></blockquote>
        <pre class="language-js"><code>let a = \`x\`;\nif (a) {}\n</code></pre>
        <hr>
        <p>Run <code>npm i</code><br>then wait.</p>
      </article>`);
    expect(article()).toBe(
      [
        '# Maps',
        'They **fold** and *tear*, see [the guide](https://maps.example/a%20b%28c%29).',
        '### Kinds',
        '- Paper\n- Folded\n- Digital',
        '1. One\n2. Two',
        '> All maps lie.\n>\n> Some help.',
        '```js\nlet a = `x`;\nif (a) {}\n```',
        '---',
        'Run `npm i`\\\nthen wait.',
      ].join('\n\n'),
    );
  });

  it('escapes text that would read as Markdown', () => {
    page(`<main>
      <p># Not a heading</p>
      <p>- not a list, 1. not either</p>
      <p>2) nor this</p>
      <p>[a](ariadne:page/x) *b* _c_ \`d\` ~e~ &lt;details&gt; a|b \\</p>
      <p>$$</p>
      <p>echo $HOME/$PATH</p>
    </main>`);
    expect(article()).toBe(
      [
        '\\# Not a heading',
        '\\- not a list, 1. not either',
        '2\\) nor this',
        '\\[a\\](ariadne:page/x) \\*b\\* \\_c\\_ \\`d\\` \\~e\\~ \\<details\\> a\\|b \\\\',
        '\\$\\$',
        'echo \\$HOME/\\$PATH',
      ].join('\n\n'),
    );
  });

  it('keeps only web links and code without backticks', () => {
    page(`<article><p>
      <a href="javascript:alert(1)">run</a>
      <a href="mailto:a@b.example">mail</a>
      <a href="https://a.example/"> </a>
      <code>a\`b</code> <code>a*b_c</code>
    </p></article>`);
    expect(article()).toBe('run mail a\\`b `a*b_c`');
  });

  it('reads the longest article, without navigation, asides, forms or hidden parts', () => {
    page(`
      <header><p>Site name</p></header>
      <nav><p>Home</p></nav>
      <article><p>Teaser</p></article>
      <article>
        <p>Body text that is longer.</p>
        <aside><p>Related</p></aside>
        <form><p>Subscribe</p></form>
        <p hidden>Secret</p>
        <div aria-hidden="true"><p>Icon</p></div>
        <script>var x = 1;</script>
        <footer>Share</footer>
      </article>`);
    expect(article()).toBe('Body text that is longer.');
  });

  it('falls back to the body when there is no article or main', () => {
    page(`<header>Site</header><div><p>One</p>Loose <b>text</b></div>`);
    expect(article()).toBe('One\n\nLoose **text**');
  });

  it('makes a table of plain text, the first row as its header', () => {
    page(`<article><table>
      <tr><th>Name</th><th>Use | kind</th></tr>
      <tr><td><b>Map</b></td></tr>
    </table></article>`);
    expect(article()).toBe(
      '| Name | Use \\| kind |\n| --- | --- |\n| Map |   |',
    );
  });

  it('numbers each nested list by its own kind', () => {
    page(
      `<article><ol><li>One<ul><li>Dot</li></ul></li><li>Two</li></ol></article>`,
    );
    expect(article()).toBe('1. One\n- Dot\n2. Two');
  });

  it('counts table cells and list items as the host does', () => {
    const cells = Array.from({ length: 10 }, (_, i) => `<td>${i}</td>`).join(
      '',
    );
    const rows = Array.from({ length: 30 }, () => `<tr>${cells}</tr>`).join('');
    page(
      `<article><p>Intro</p><table>${rows}</table><ul><li>a</li><li>b</li></ul></article>`,
    );
    const clip = readClip('article', { ...CLIP_LIMITS, blocks: 100 });
    // Intro (1), then 9 rows of 10 cells and the table itself (91).
    expect(
      clip.markdown.split('\n').filter((l) => l.startsWith('| 0')),
    ).toHaveLength(9);
    expect(clip.markdown).not.toContain('- a');
    expect(clip.truncated).toBe(true);
  });

  it('splits long text into paragraphs the host still formats', () => {
    const words = Array.from({ length: 30 }, (_, i) => `w*${i}`).join(' ');
    page(`<article><p>${words} <b>bold</b></p></article>`);
    const parts = readClip('article', {
      ...CLIP_LIMITS,
      paragraph: 40,
    }).markdown.split('\n\n');
    expect(parts.every((part) => part.length <= 40)).toBe(true);
    expect(parts.join(' ').replace(/ +/g, ' ')).toBe(
      `${Array.from({ length: 30 }, (_, i) => `w\\*${i}`).join(' ')} **bold**`,
    );
  });

  it('stops at the limits and says so', () => {
    page(
      `<article>${Array.from({ length: 50 }, (_, i) => `<p>Paragraph ${i}</p>`).join('')}</article>`,
    );
    const limits = { ...CLIP_LIMITS, blocks: 3 };
    expect(readClip('article', limits)).toEqual({
      markdown: 'Paragraph 0\n\nParagraph 1\n\nParagraph 2',
      truncated: true,
    });
    const short = readClip('article', { ...CLIP_LIMITS, chars: 30 });
    expect(short.markdown).toBe('Paragraph 0\n\nParagraph 1');
    expect(short.truncated).toBe(true);
    let deep = '<p>Deep</p>';
    for (let i = 0; i < 100; i++) deep = `<div>${deep}</div>`;
    page(`<article><p>Top</p>${deep}</article>`);
    expect(readClip('article', CLIP_LIMITS)).toEqual({
      markdown: 'Top',
      truncated: true,
    });
  });
});

describe('readClip, selection', () => {
  it('is empty when nothing is selected', () => {
    page('<p>Text</p>');
    expect(readClip('selection', CLIP_LIMITS)).toEqual({
      markdown: '',
      truncated: false,
    });
  });

  it('clips the selected blocks, asides included', () => {
    page(
      `<h2>Intro</h2><p>One <i>two</i></p><aside>Note</aside><p>Not this</p>`,
    );
    const [heading, , aside] = document.body.children;
    select(heading!, aside);
    expect(readClip('selection', CLIP_LIMITS).markdown).toBe(
      '## Intro\n\nOne *two*\n\nNote',
    );
  });

  it('keeps the whole selection only for a cut quick capture', () => {
    const text = 'first words ' + 'more '.repeat(40_000) + 'last words';
    page(`<p>${text}</p>`);
    select(document.querySelector('p')!);
    const clip = readClip('selection', CLIP_LIMITS);
    expect(clip.truncated).toBe(true);
    expect(clip.markdown).not.toContain('last words');
    expect(clip).not.toHaveProperty('fullSelection');
    expect(readClip('capture', CLIP_LIMITS)).toEqual({
      ...clip,
      fullSelection: text,
    });
  });

  it('keeps text even if the first block cannot fit, and leaves short captures alone', () => {
    page('<pre>Too long for one block</pre>');
    select(document.querySelector('pre')!);
    expect(readClip('capture', { ...CLIP_LIMITS, chars: 10 })).toEqual({
      markdown: '',
      truncated: true,
      fullSelection: 'Too long for one block',
    });
    expect(readClip('capture', CLIP_LIMITS)).toEqual(
      readClip('selection', CLIP_LIMITS),
    );
  });

  it('reports the cut without sending a second partial copy if the selection exceeds the page limit', () => {
    page('<p>First</p><p>Second</p>');
    select(document.body.firstChild!, document.body.lastChild!);
    expect(
      readClip('capture', { ...CLIP_LIMITS, blocks: 1, selection: 10 }),
    ).toEqual({
      markdown: 'First',
      truncated: true,
    });
  });

  it('keeps the kind of block the selection sits in', () => {
    page(
      `<pre>line one\nline two</pre><ul><li>A</li><li>B</li><li>C</li></ul>`,
    );
    const pre = document.querySelector('pre')!;
    select(pre.firstChild!);
    expect(readClip('selection', CLIP_LIMITS).markdown).toBe(
      '```\nline one\nline two\n```',
    );
    const items = document.querySelectorAll('li');
    select(items[0]!, items[1]);
    expect(readClip('selection', CLIP_LIMITS).markdown).toBe('- A\n- B');
  });
});

describe('clipScript', () => {
  it('runs on its own and reads the page', () => {
    page('<article><p>Hello <b>there</b></p></article>');
    // eslint-disable-next-line @typescript-eslint/no-implied-eval -- runs the script as a web page would
    const run = new Function(
      `return ${clipScript('article')}`,
    ) as () => ClipText;
    expect(run()).toEqual({ markdown: 'Hello **there**', truncated: false });
  });
});
