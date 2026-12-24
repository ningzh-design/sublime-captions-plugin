import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { compareLength } from './length';
import { checkMedia, findMedia, linkMedia, listMedia, mediaBeside, mediaDuration, parseRange } from './media';

describe('findMedia', () => {
  let directory: string;
  beforeEach(async () => {
    directory = await realpath(await mkdtemp(path.join(tmpdir(), 'captions-media-')));
  });
  afterEach(() => rm(directory, { recursive: true }));

  const find = async (subtitle: string, ...files: string[]) => {
    await Promise.all(files.map((file) => writeFile(path.join(directory, file), 'x')));
    const found = await findMedia(path.join(directory, subtitle));
    return found && path.basename(found);
  };

  it('takes the file with the same name, video before audio', async () => {
    expect(await find('talk.srt', 'talk.m4a', 'talk.mp4', 'other.mp4')).toBe('talk.mp4');
  });

  it('looks past a language code or the suffix of a saved result', async () => {
    expect(await find('talk_EN.srt', 'talk.mov')).toBe('talk.mov');
    expect(await find('talk.zh-Hant.srt')).toBe('talk.mov');
    expect(await find('talk_proofread.srt')).toBe('talk.mov');
    for (const name of ['talk_original.srt', 'talk_EN-original.srt', 'talk_original-EN.srt', 'talk_EN_unproofread.srt'])
      expect(await find(name)).toBe('talk.mov');
  });

  it('does not guess', async () => {
    expect(await find('talk-2.srt', 'talk.mp4', 'talk notes.txt')).toBeUndefined();
  });

  it('refuses files that are not recordings', async () => {
    await writeFile(path.join(directory, 'secret.txt'), 'x');
    await expect(checkMedia(path.join(directory, 'secret.txt'))).rejects.toThrow('not a supported');
  });
});

/** The boxes of an MP4 file that carry its length, after some data as cameras write it. */
function mp4(duration: number) {
  const box = (type: string, ...content: Buffer[]) => {
    const body = Buffer.concat(content);
    const header = Buffer.alloc(8);
    header.writeUInt32BE(body.length + 8, 0);
    header.write(type, 4, 'latin1');
    return Buffer.concat([header, body]);
  };
  const header = Buffer.alloc(100);
  header.writeUInt32BE(1000, 12);
  header.writeUInt32BE(duration * 1000, 16);
  return Buffer.concat([
    box('ftyp', Buffer.alloc(8)),
    box('mdat', Buffer.alloc(500)),
    box('moov', box('mvhd', header)),
  ]);
}

describe('linkMedia', () => {
  let directory: string;
  const file = (name: string) => path.join(directory, name);
  beforeEach(async () => {
    directory = await realpath(await mkdtemp(path.join(tmpdir(), 'captions-link-')));
  });
  afterEach(() => rm(directory, { recursive: true }));

  it('reads the length of an MP4 and copes with damaged files', async () => {
    await writeFile(file('a.mp4'), mp4(90));
    await writeFile(file('b.mp4'), 'not a video');
    expect(await mediaDuration(file('a.mp4'))).toBe(90);
    expect(await mediaDuration(file('b.mp4'))).toBeUndefined();
  });

  it('takes the file with the same name when the length fits or is unknown', async () => {
    await writeFile(file('talk.mp4'), mp4(610));
    await writeFile(file('clip.webm'), 'x');
    expect((await linkMedia(file('talk.srt'), 600)).media).toBe(file('talk.mp4'));
    expect((await linkMedia(file('clip.srt'), 600)).media).toBe(file('clip.webm'));
  });

  it('offers a choice when the file with the same name is the raw footage', async () => {
    await writeFile(file('talk.mp4'), mp4(1500));
    await writeFile(file('final.mp4'), mp4(605));
    const { media, candidates } = await linkMedia(file('talk.srt'), 600);
    expect(media).toBeUndefined();
    expect(candidates.map(({ path: found, length }) => [path.basename(found), length])).toEqual([
      ['final.mp4', 'fits'],
      ['talk.mp4', 'long'],
    ]);
  });
});

describe('choosing in the editor', () => {
  let directory: string;
  const file = (name: string) => path.join(directory, name);
  beforeEach(async () => {
    directory = await realpath(await mkdtemp(path.join(tmpdir(), 'captions-choose-')));
  });
  afterEach(() => rm(directory, { recursive: true }));

  it('puts the closest name first among recordings that fit', async () => {
    for (const name of ['a.mp4', 'talk.mp4', 'talk_v2.mp4']) await writeFile(file(name), mp4(610));
    const found = await listMedia(file('talk_v2.srt'), 600);
    expect(found.map((item) => path.basename(item.path))).toEqual(['talk_v2.mp4', 'talk.mp4', 'a.mp4']);
  });

  it('only reaches recordings beside the subtitles', async () => {
    await writeFile(file('talk.mp4'), 'x');
    await writeFile(file('secret.txt'), 'x');
    const find = (name: string, size?: number) => mediaBeside(file('talk.srt'), name, size);
    expect(await find('talk.mp4')).toBe(file('talk.mp4'));
    expect(await find('talk.mp4', 1)).toBe(file('talk.mp4'));
    expect(await find('talk.mp4', 2)).toBeUndefined();
    expect(await find('../talk.mp4')).toBeUndefined();
    expect(await find('secret.txt')).toBeUndefined();
  });
});

describe('compareLength', () => {
  it('allows an ending without speech, but not another cut', () => {
    expect(compareLength(600, 655)).toBe('fits');
    expect(compareLength(600, 700)).toBe('long');
    expect(compareLength(20, 45)).toBe('fits');
    expect(compareLength(600, 590)).toBe('short');
  });
});

describe('parseRange', () => {
  it('reads the forms players send', () => {
    expect(parseRange('bytes=0-', 100)).toEqual([0, 99]);
    expect(parseRange('bytes=10-19', 100)).toEqual([10, 19]);
    expect(parseRange('bytes=90-500', 100)).toEqual([90, 99]);
    expect(parseRange('bytes=-10', 100)).toEqual([90, 99]);
  });

  it('tells apart no range and an impossible one', () => {
    expect(parseRange(undefined, 100)).toBeUndefined();
    expect(parseRange('bytes=100-', 100)).toBeNull();
  });
});
