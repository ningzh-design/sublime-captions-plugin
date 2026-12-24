import { existsSync, readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

const read = (file: string) => JSON.parse(readFileSync(file, 'utf8'));

it('gives every AI client the same version', () => {
  const { version } = read('package.json');
  for (const file of ['plugin/.claude-plugin/plugin.json', 'plugin/.codex-plugin/plugin.json', 'gemini-extension.json'])
    expect(read(file).version, file).toBe(version);
  expect(readFileSync('src/index.ts', 'utf8')).toContain(`VERSION = '${version}'`);
});

it('has the skill where Gemini CLI looks for it', () => {
  expect(existsSync('skills/edit-subtitles/SKILL.md')).toBe(true);
});
