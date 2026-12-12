import {
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
  existsSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { savedFile, withInstructions } from './agents-file.ts';

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'ariadne-agents-file-'));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const file = () => join(root, 'AGENTS.md');

describe('withInstructions', () => {
  it('makes a file of the instructions between its markers', () => {
    expect(withInstructions(null, 'Use tabs.\n')).toEqual({
      how: 'create',
      text: '<!-- ariadne:project-instructions -->\nUse tabs.\n<!-- /ariadne:project-instructions -->\n',
    });
  });

  it('adds them under a heading at the end of a file, then replaces only them', () => {
    const added = withInstructions('# Repo rules\n\nBe kind.', 'Use tabs.');
    expect(added.how).toBe('add');
    expect(added.text).toBe(
      '# Repo rules\n\nBe kind.\n\n<!-- ariadne:project-instructions -->\n## Project instructions\n\nUse tabs.\n<!-- /ariadne:project-instructions -->\n',
    );
    const replaced = withInstructions(
      `${added.text}\nMore by hand.\n`,
      'Use spaces.',
    );
    expect(replaced.how).toBe('replace');
    expect(replaced.text).toBe(
      '# Repo rules\n\nBe kind.\n\n<!-- ariadne:project-instructions -->\n## Project instructions\n\nUse spaces.\n<!-- /ariadne:project-instructions -->\n\nMore by hand.\n',
    );
  });
});

describe('savedFile', () => {
  it('writes the file and undoes it, making none where there was none', async () => {
    const saved = await savedFile(root, 'Use tabs.');
    expect(saved.save).toEqual({ path: file(), how: 'create' });
    await saved.write();
    expect(readFileSync(file(), 'utf8')).toContain('Use tabs.');
    await saved.undo();
    expect(existsSync(file())).toBe(false);
  });

  it('puts the old text back, but not over a change made since', async () => {
    writeFileSync(file(), 'Mine.');
    const saved = await savedFile(root, 'Use tabs.');
    await saved.write();
    await saved.undo();
    expect(readFileSync(file(), 'utf8')).toBe('Mine.');

    const again = await savedFile(root, 'Use tabs.');
    await again.write();
    writeFileSync(file(), 'Edited since.');
    await expect(again.undo()).rejects.toThrow(/changed since/);
    expect(readFileSync(file(), 'utf8')).toBe('Edited since.');
  });

  it('refuses a file too long to be instructions', async () => {
    writeFileSync(file(), 'x'.repeat(1024 * 1024 + 1));
    await expect(savedFile(root, 'Use tabs.')).rejects.toThrow(/over 1 MB/);
  });
});
