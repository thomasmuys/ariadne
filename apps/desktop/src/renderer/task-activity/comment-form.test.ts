// @vitest-environment happy-dom
import { PAGE_CONTENT_FIELD } from '@ariadne/contracts';
import { describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import type { MountEditor } from '../tasks/task-descriptions.ts';
import { createCommentForm } from './comment-form.ts';

function setup() {
  const mounts: { doc: Y.Doc; editable: boolean[]; destroyed: number }[] = [];
  const mountEditor: MountEditor = (_element, doc) => {
    const mount = { doc, editable: [] as boolean[], destroyed: 0 };
    mounts.push(mount);
    return {
      destroy: () => void mount.destroyed++,
      focus: () => {},
      applyAiUpdate: () => {},
      setEditable: (editable) => void mount.editable.push(editable),
    };
  };
  let answer: (stored: boolean) => void = () => {};
  const onSubmit = vi.fn(
    () => new Promise<boolean>((resolve) => (answer = resolve)),
  );
  const form = createCommentForm({
    mountEditor,
    label: 'New comment',
    submit: 'Comment',
    onSubmit,
    clearOnSend: true,
  });
  const write = (text: string) => {
    const paragraph = new Y.XmlElement('paragraph');
    paragraph.insert(0, [new Y.XmlText(text)]);
    mounts
      .at(-1)!
      .doc.getXmlFragment(PAGE_CONTENT_FIELD)
      .insert(0, [paragraph]);
  };
  const send = () =>
    [...form.element.querySelectorAll('button')]
      .find((b) => b.textContent === 'Comment')!
      .click();
  return {
    form,
    mounts,
    write,
    send,
    onSubmit,
    answer: (s: boolean) => answer(s),
  };
}

describe('comment form', () => {
  it('holds the words still while a comment is on its way', async () => {
    const t = setup();
    t.write('Hello');
    t.send();
    expect(t.onSubmit).toHaveBeenCalledOnce();
    expect(t.mounts[0]!.editable).toEqual([false]);
    t.answer(false);
    await Promise.resolve();
    await Promise.resolve();
    expect(t.mounts[0]!.editable).toEqual([false, true]);
    expect(t.mounts).toHaveLength(1);
  });

  it('mounts nothing more when closed before the send is stored', async () => {
    const t = setup();
    t.write('Hello');
    t.send();
    t.form.destroy();
    t.answer(true);
    await Promise.resolve();
    await Promise.resolve();
    expect(t.mounts).toHaveLength(1);
    expect(t.mounts[0]!.destroyed).toBe(1);
  });
});
