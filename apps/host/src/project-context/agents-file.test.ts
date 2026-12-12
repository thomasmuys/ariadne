import {
  chmodSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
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

describe('withInstructions with stray comments', () => {
  const START = '<!-- ariadne:project-instructions -->';
  const END = '<!-- /ariadne:project-instructions -->';

  it('replaces only the section right before the end, never the user’s text', () => {
    const before = `${START}\nold stray\nMine.\n${START}\nOld.\n${END}\n`;
    const { text } = withInstructions(before, 'New.');
    expect(text).toBe(`${START}\nold stray\nMine.\n${START}\nNew.\n${END}\n`);
  });

  it('refuses a file with only one of the comments, and strips them from the page', () => {
    expect(() => withInstructions(`${START}\nMine.`, 'New.')).toThrow(
      /only one of the comments/,
    );
    expect(withInstructions(null, `A ${END} B`).text).toBe(
      `${START}\nA  B\n${END}\n`,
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

  it('writes through a link inside the repository, keeping the mode, and refuses one outside', async () => {
    writeFileSync(join(root, 'RULES.md'), 'Mine.');
    chmodSync(join(root, 'RULES.md'), 0o600);
    symlinkSync(join(root, 'RULES.md'), file());
    const saved = await savedFile(root, 'Use tabs.');
    await saved.write();
    expect(readFileSync(join(root, 'RULES.md'), 'utf8')).toContain('Use tabs.');
    expect(statSync(join(root, 'RULES.md')).mode & 0o777).toBe(0o600);
    rmSync(file());
    const outside = mkdtempSync(join(tmpdir(), 'ariadne-outside-'));
    try {
      writeFileSync(join(outside, 'x.md'), 'x');
      symlinkSync(join(outside, 'x.md'), file());
      await expect(savedFile(root, 'Use tabs.')).rejects.toThrow(
        /outside the repository/,
      );
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });
});
