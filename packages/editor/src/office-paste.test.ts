// @vitest-environment happy-dom
import { afterEach, expect, it } from 'vitest';
import * as Y from 'yjs';
import { typicalMs } from '../../../test-fixtures/timing.ts';
import { createPageEditor, type Editor } from './index.ts';
import { officeHtml } from './office-paste.ts';

let editor: Editor;
afterEach(() => editor?.destroy());

function paste(html: string, text = '') {
  editor = createPageEditor({
    element: document.createElement('div'),
    doc: new Y.Doc(),
  });
  const data = new DataTransfer();
  data.setData('text/html', html);
  data.setData('text/plain', text);
  editor.view.pasteHTML(
    html,
    new ClipboardEvent('paste', { clipboardData: data }),
  );
  editor.state.doc.check();
  return editor.state.doc;
}

// Reduced clipboard fragments, retaining the conditional comments and
// list markers Word emits, and Docs' wrapper and sibling sublists.
const word = `<html xmlns:o="urn:schemas-microsoft-com:office:office">
<head><meta name=Generator content="Microsoft Word 15"><style>p.MsoNormal {color:red}</style></head>
<body><!--StartFragment--><div class=WordSection1>
<h1><span lang=EN-US>Notes<o:p></o:p></span></h1>
<p class=MsoListParagraphCxSpFirst style='mso-list:l0 level1 lfo1'><![if !supportLists]><span style='mso-list:Ignore'>1.<span style='font:7.0pt "Times New Roman"'>&nbsp;&nbsp;</span></span><![endif]><b>Plan</b></p>
<p class=MsoListParagraphCxSpMiddle style='mso-list:l0 level2 lfo1'><span style='font-family:Symbol;mso-list:Ignore'>·&nbsp;</span><i>Draft</i></p>
<p class=MsoListParagraphCxSpLast style='mso-list:l0 level1 lfo1'><span style='mso-list:Ignore'>2.</span>Ship<a href="#_msocom_1">[A1]</a></p>
<p class=MsoHeading3>Review</p>
<p class=MsoListParagraph style="mso-list:l1 level1 lfo2"><span style="mso-list:Ignore">☑</span>Done</p>
<p class=MsoListParagraph style="mso-list:l1 level1 lfo2"><span style="mso-list:Ignore">☐</span>Open</p>
<div style='mso-element:comment-list'><p class=MsoCommentText>private</p></div>
</div><!--EndFragment--></body></html>`;

it('reconstructs Word list levels and drops markers, comments and Office styles', () => {
  const doc = paste(word);
  expect(doc.child(0).attrs.level).toBe(1);
  expect(doc.child(1).toString()).toBe(
    'orderedList(listItem(paragraph(bold("Plan")), bulletList(listItem(paragraph(italic("Draft"))))), listItem(paragraph("Ship")))',
  );
  expect(doc.child(2).attrs.level).toBe(3);
  expect(doc.child(3).type.name).toBe('taskList');
  expect(doc.child(3).child(0).attrs.checked).toBe(true);
  expect(doc.child(3).child(1).attrs.checked).toBe(false);
  expect(doc.textContent).toBe('NotesPlanDraftShipReviewDoneOpen');
  expect(officeHtml(word)).not.toMatch(/style|span|Mso|private/);
});

const docs = `<meta charset='utf-8'><b style="font-weight:normal;" id="docs-internal-guid-44d40141-7fff-5157-04a7-e77f7990ba16">
<h2 dir="ltr"><span style="font-size:16pt;font-family:Arial,sans-serif;">Agenda</span></h2>
<ul style="margin-top:0;margin-bottom:0;"><li dir="ltr"><p dir="ltr"><span style="font-weight:700;">One</span></p></li>
<ol start="3"><li dir="ltr"><p><a href="https://example.org/"><span style="font-style:italic;">Two</span></a></p></li></ol></ul>
<ul><li aria-checked="false"><p>Read</p></li><li aria-checked="true"><p>Write</p></li></ul>
<table style="border-collapse:collapse"><tbody><tr><td><p dir="ltr">A</p></td><td><p>B</p></td></tr></tbody></table></b>`;

it('keeps Docs inline formatting, nested numbering, checks and cells', () => {
  const doc = paste(docs);
  expect(doc.child(0).attrs.level).toBe(2);
  expect(doc.child(0).toString()).toBe('heading("Agenda")');
  const item = doc.child(1).child(0);
  expect(item.child(0).toString()).toBe('paragraph(bold("One"))');
  expect(item.child(1).attrs.start).toBe(3);
  const link = item.child(1).child(0).child(0).child(0);
  expect(link.marks.map((m) => m.type.name)).toEqual(['link', 'italic']);
  expect(link.marks[0]?.attrs.href).toBe('https://example.org/');
  expect(doc.child(2).child(0).attrs.checked).toBe(false);
  expect(doc.child(2).child(1).attrs.checked).toBe(true);
  expect(doc.child(3).toString()).toBe(
    'table(tableRow(tableCell(paragraph("A")), tableCell(paragraph("B"))))',
  );
});

it('only passes safe markup and escaped text on to the editor', () => {
  const html =
    '<p class=MsoNormal onclick="bad()"><script>bad()</script><a href="javascript:bad()">Hello</a>&lt;img&gt;<img src="file:///private"></p>';
  expect(paste(html).textContent).toBe('Hello<img>');
  expect(officeHtml(html)).toBe('<p>Hello&lt;img&gt;</p>');
});

it.each(['<span>'.repeat(10000), 'a'.repeat(2200000)])(
  'falls back to clipboard text beyond parser limits',
  (body) => {
    expect(paste('<p class=MsoNormal>' + body, 'Plain').textContent).toBe(
      'Plain',
    );
  },
);

it('leaves other HTML alone', () => {
  const html =
    '<p data-pm-slice="1 1 []"><strong>Copy from Microsoft Word</strong></p>';
  expect(officeHtml(html)).toBe(html);
});

it('cleans a megabyte of formatted paragraphs quickly', () => {
  const html = (
    '<p class=MsoNormal><span style="font-family:Calibri">' +
    'word '.repeat(200) +
    '</span></p>'
  ).repeat(1000);
  expect(officeHtml(html)).toContain('<p>word ');
  expect(typicalMs(() => officeHtml(html), 3)).toBeLessThan(1000);
});

it('keeps checked inputs and Word numbering that starts mid-list', () => {
  const doc = paste(
    `<p class=MsoListParagraph><span style="mso-list:Ignore">4.</span>Fourth</p><ol><li> <input type="checkbox" checked>Read</li><li><input type="checkbox">Write</li></ol>`,
  );
  expect(doc.child(0).attrs.start).toBe(4);
  expect(doc.child(1).type.name).toBe('taskList');
  expect(doc.child(1).child(0).attrs.checked).toBe(true);
  expect(doc.child(1).child(1).attrs.checked).toBe(false);
  expect(doc.textContent).toBe('FourthReadWrite');
});
