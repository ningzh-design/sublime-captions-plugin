import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { canHaveGlossary, Glossaries } from './glossary';

const setUp = () => {
  const data = mkdtempSync(path.join(tmpdir(), 'glossary-'));
  return { file: path.join(data, 'glossaries.json'), glossaries: new Glossaries(data) };
};

describe('Glossaries', () => {
  it('names a new one like the folder, and uses the nearest', async () => {
    const { glossaries } = setUp();
    await glossaries.change({ folder: '/work/show', add: ['Ann'] });
    await glossaries.change({ folder: '/other/show', add: ['Bob'] });
    await glossaries.change({ name: 'Guests', folder: '/work/show/guests', add: ['Cy'] });
    expect((await glossaries.list()).map(({ name }) => name).sort()).toEqual(['Guests', 'show', 'show (2)']);
    expect((await glossaries.forFolder('/work/show/guests/one'))?.terms).toEqual(['Cy']);
    expect((await glossaries.forFolder('/work/show'))?.terms).toEqual(['Ann']);
    expect(await glossaries.forFolder('/work/showroom')).toBeUndefined();
  });

  it('keeps every change made at the same time, and drops one that is empty', async () => {
    const { glossaries } = setUp();
    await Promise.all(['Ann', 'Bob', 'Ann'].map((term) => glossaries.change({ name: 'A', add: [term] })));
    expect((await glossaries.list())[0].terms).toEqual(['Ann', 'Bob']);
    expect(await glossaries.change({ name: 'a', remove: ['Ann', 'Bob'] })).toBeNull();
    expect(await glossaries.list()).toEqual([]);
    await expect(glossaries.change({ name: 'A' })).rejects.toThrow(/no glossary/);
  });

  it('does not write over a file it cannot read', async () => {
    const { file, glossaries } = setUp();
    writeFileSync(file, '{ broken');
    await expect(glossaries.change({ name: 'A', add: ['Ann'] })).rejects.toThrow(/cannot be read/);
    expect(readFileSync(file, 'utf8')).toBe('{ broken');
  });

  it('takes no folder that has files of all kinds', () => {
    expect(['Downloads', 'Movies', '.'].map((name) => canHaveGlossary(path.join(homedir(), name)))).toEqual([
      false,
      false,
      false,
    ]);
    expect(canHaveGlossary(path.join(homedir(), 'Movies', 'Show'))).toBe(true);
  });
});
