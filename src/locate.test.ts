import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { describeFile as describeOnDisk, findPlaces, locate } from './locate';
import { sampleRanges } from './sample';

let directory: string;
beforeEach(async () => {
  directory = await realpath(await mkdtemp(path.join(tmpdir(), 'captions-locate-')));
});
afterEach(() => rm(directory, { recursive: true }));

/** As the page describes a file. */
function describeFile(name: string, content: Buffer) {
  const hash = createHash('sha256');
  for (const [start, end] of sampleRanges(content.length)) hash.update(content.subarray(start, end));
  return { name, size: content.length, sample: hash.digest('hex') };
}

it('samples the start, middle and end, also of small files', () => {
  expect(sampleRanges(10)).toEqual([
    [0, 10],
    [0, 10],
    [0, 10],
  ]);
  const size = 1_000_000;
  const ranges = sampleRanges(size);
  expect(ranges[0][0]).toBe(0);
  expect(ranges[2][1]).toBe(size);
  expect(ranges.every(([start, end]) => end - start === 65536)).toBe(true);
});

it('finds a picked file in a folder below, and only that very file', async () => {
  const content = Buffer.alloc(300_007, 'a');
  const other = Buffer.from(content);
  other[150_000] = 0;
  await mkdir(path.join(directory, 'one'));
  await mkdir(path.join(directory, 'two'));
  await writeFile(path.join(directory, 'one', 'talk.mp4'), other);
  await writeFile(path.join(directory, 'two', 'talk.mp4'), content);

  expect(await locate(describeFile('talk.mp4', content), [directory])).toBe(path.join(directory, 'two', 'talk.mp4'));
  const changed = Buffer.from(content);
  changed[0] = 0;
  expect(await locate(describeFile('talk.mp4', changed), [directory])).toBeUndefined();
  expect(await locate({ name: 'talk.mp4', size: content.length, sample: '' }, [directory])).toBeUndefined();
});

it('finds every copy of a file, except our own', async () => {
  const content = Buffer.from('1\n00:00:01,000 --> 00:00:02,000\nhello\n');
  const files = ['one', 'two', 'ours'].map((name) => path.join(directory, name, 'talk.srt'));
  for (const file of files) {
    await mkdir(path.dirname(file));
    await writeFile(file, content);
  }
  const picked = await describeOnDisk(files[2]);
  expect(picked).toEqual(describeFile('talk.srt', content));
  const found: string[] = [];
  const search = findPlaces(picked, { folders: [directory], skip: path.join(directory, 'ours') });
  for await (const file of search) found.push(file);
  expect(found.sort()).toEqual(files.slice(0, 2));
});
