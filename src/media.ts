import { createReadStream } from 'node:fs';
import { open, readdir, realpath, stat, type FileHandle } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { resolvePath } from './files';
import { nearestRate, type VideoFrame } from './handoff';
import { compareLength } from './length';

// Whether a file really plays depends on the codecs of the user's browser; the editor reports failures.
const VIDEO_TYPES: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.mov': 'video/mp4',
  '.webm': 'video/webm',
  '.mkv': 'video/x-matroska',
};
const AUDIO_TYPES: Record<string, string> = {
  '.m4a': 'audio/mp4',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.aac': 'audio/aac',
  '.flac': 'audio/flac',
  '.ogg': 'audio/ogg',
};
const TYPES = { ...VIDEO_TYPES, ...AUDIO_TYPES };

const extensionOf = (file: string) => path.extname(file).toLowerCase();

// What subtitle files add to the name of their video: a language code or the suffix of our own output.
const SUFFIX =
  /^[._ -]+(?:[a-z]{2}(?:-[a-z]{2,4})?|proofread|[a-z]{2}_unproofread|(?:[a-z]{2}-)?original|original-[a-z]{2}|subtitles?|captions?|字幕)$/i;

const MAX_CANDIDATES = 10;
/** Enough to tell the frame rate of a recording whose frames are not evenly spaced. */
const MAX_TIMES = 10_000;
const MP4_FAMILY = new Set(['.mp4', '.m4v', '.mov', '.m4a']);

/** Where the contents of the first box of this type start and end, among the boxes from `start` to `end`. */
async function findBox(file: FileHandle, type: string, start: number, end: number): Promise<[number, number] | null> {
  const header = Buffer.alloc(16);
  for (let at = start; at + 8 <= end;) {
    const { bytesRead } = await file.read(header, 0, 16, at);
    if (bytesRead < 8) return null;
    const short = header.readUInt32BE(0);
    const size = short === 1 && bytesRead === 16 ? Number(header.readBigUInt64BE(8)) : short || end - at;
    if (size < 8) return null;
    if (header.toString('latin1', 4, 8) === type) return [at + (short === 1 ? 16 : 8), Math.min(at + size, end)];
    at += size;
  }
  return null;
}

/** Length in seconds, read from the header of MP4 and MOV files. Unknown for other formats. */
export async function mediaDuration(path: string): Promise<number | undefined> {
  if (!MP4_FAMILY.has(extensionOf(path))) return undefined;
  const file = await open(path).catch(() => null);
  if (!file) return undefined;
  try {
    const movie = await findBox(file, 'moov', 0, (await file.stat()).size);
    const header = movie && (await findBox(file, 'mvhd', ...movie));
    if (!header) return undefined;
    const data = Buffer.alloc(32);
    await file.read(data, 0, 32, header[0]);
    const isLong = data[0] === 1;
    const timescale = data.readUInt32BE(isLong ? 20 : 12);
    const duration = isLong ? Number(data.readBigUInt64BE(24)) : data.readUInt32BE(16);
    return timescale > 0 && duration > 0 ? duration / timescale : undefined;
  } catch {
    return undefined;
  } finally {
    await file.close();
  }
}

/** Size and frame rate of the picture, read from the header of MP4 and MOV files. Unknown for other formats. */
export async function videoFrame(path: string): Promise<VideoFrame | undefined> {
  if (!MP4_FAMILY.has(extensionOf(path))) return undefined;
  const file = await open(path).catch(() => null);
  if (!file) return undefined;
  const read = async (at: number, length: number) => {
    const data = Buffer.alloc(length);
    await file.read(data, 0, length, at);
    return data;
  };
  try {
    const movie = await findBox(file, 'moov', 0, (await file.stat()).size);
    if (!movie) return undefined;
    let [at] = movie;
    for (;;) {
      const track = await findBox(file, 'trak', at, movie[1]);
      if (!track) return undefined;
      at = track[1];
      const inside = async (...types: string[]) => {
        let box: [number, number] | null = track;
        for (const type of types) box = box && (await findBox(file, type, ...box));
        return box;
      };
      const handler = await inside('mdia', 'hdlr');
      if (!handler || (await read(handler[0] + 8, 4)).toString('latin1') !== 'vide') continue;
      const [header, media, times] = [
        await inside('tkhd'),
        await inside('mdia', 'mdhd'),
        await inside('mdia', 'minf', 'stbl', 'stts'),
      ];
      if (!header || !media || !times) return undefined;

      // Phones store upright video lying down, with a matrix that turns it.
      const matrix = await read(header[0] + ((await read(header[0], 1))[0] === 1 ? 52 : 40), 44);
      const size = [36, 40].map((place) => Math.round(matrix.readUInt32BE(place) / 65536));
      const isTurned = matrix.readInt32BE(0) === 0 && matrix.readInt32BE(4) !== 0;
      const [width, height] = isTurned ? size.reverse() : size;

      const clock = await read(media[0], 24);
      const timescale = clock.readUInt32BE(clock[0] === 1 ? 20 : 12);
      const entries = await read(times[0] + 8, Math.min(times[1] - times[0] - 8, MAX_TIMES * 8));
      const count = Math.min((await read(times[0] + 4, 4)).readUInt32BE(0), Math.floor(entries.length / 8));
      let [frames, duration] = [0, 0];
      for (let i = 0; i < count; i++) {
        const same = entries.readUInt32BE(i * 8);
        frames += same;
        duration += same * entries.readUInt32BE(i * 8 + 4);
      }
      if (!(width > 0 && height > 0 && duration > 0 && timescale > 0)) return undefined;
      return { width, height, rate: nearestRate((frames * timescale) / duration) };
    }
  } catch {
    return undefined;
  } finally {
    await file.close();
  }
}

export interface Candidate {
  path: string;
  /** In seconds, when it could be read. */
  duration?: number;
  length: ReturnType<typeof compareLength> | 'unknown';
}

async function describeRecording(path: string, subtitlesEnd: number): Promise<Candidate> {
  const duration = await mediaDuration(path);
  return { path, duration, length: duration === undefined ? 'unknown' : compareLength(subtitlesEnd, duration) };
}

/** The recordings beside a subtitle file, those that fit first. */
export async function listMedia(subtitleFile: string, subtitlesEnd: number): Promise<Candidate[]> {
  const directory = path.dirname(subtitleFile);
  const names = (await readdir(directory).catch(() => [])).filter(
    (name) => extensionOf(name) in TYPES && !name.startsWith('.'),
  );
  const found = await Promise.all(names.map((name) => describeRecording(path.join(directory, name), subtitlesEnd)));
  // Names that start like the subtitles come first among recordings that fit equally well.
  const wanted = path.parse(subtitleFile).name.normalize();
  const shared = (file: string) => {
    const stem = path.parse(file).name.normalize();
    let count = 0;
    while (count < stem.length && stem[count] === wanted[count]) count++;
    return count;
  };
  const order = ['fits', 'unknown', 'long', 'short'];
  found.sort(
    (a, b) =>
      order.indexOf(a.length) - order.indexOf(b.length) ||
      shared(b.path) - shared(a.path) ||
      a.path.localeCompare(b.path),
  );
  return found.slice(0, MAX_CANDIDATES);
}

/** The full path of a recording beside the subtitles, named by the editor. With a size, only that very file. */
export async function mediaBeside(subtitleFile: string, name: string, size?: number): Promise<string | undefined> {
  if (path.basename(name) !== name) return undefined;
  const directory = path.dirname(subtitleFile);
  // Browsers and disks may write accents differently.
  const found = (await readdir(directory).catch(() => [])).find((item) => item.normalize() === name.normalize());
  if (!found || !(extensionOf(found) in TYPES)) return undefined;
  const file = path.join(directory, found);
  return size === undefined || (await stat(file)).size === size ? file : undefined;
}

/**
 * The recording for a subtitle file. One with the same name is taken unless its length says that it is another cut,
 * for example the raw footage beside the subtitles of the edited video. Otherwise the user has to choose.
 */
export async function linkMedia(subtitleFile: string, subtitlesEnd: number) {
  const named = await findMedia(subtitleFile);
  if (named) {
    const { length } = await describeRecording(named, subtitlesEnd);
    if (length === 'fits' || length === 'unknown') return { media: named, candidates: [] };
  }
  return { media: undefined, candidates: await listMedia(subtitleFile, subtitlesEnd) };
}

/** The recording named like the subtitle file: `talk.mp4` for `talk.srt` or `talk_EN.srt`. Video wins over audio. */
export async function findMedia(subtitleFile: string): Promise<string | undefined> {
  const directory = path.dirname(subtitleFile);
  const wanted = path.parse(subtitleFile).name.normalize();
  const rank = (name: string) => {
    const stem = path.parse(name).name.normalize();
    const isMatch = stem === wanted || (wanted.startsWith(stem) && SUFFIX.test(wanted.slice(stem.length)));
    if (!isMatch || !(extensionOf(name) in TYPES)) return 0;
    return (stem === wanted ? 2 : 0) + (extensionOf(name) in VIDEO_TYPES ? 2 : 1);
  };
  const names = await readdir(directory).catch(() => []);
  const [best] = names.filter((name) => rank(name) > 0).sort((a, b) => rank(b) - rank(a) || a.localeCompare(b));
  return best && checkMedia(path.join(directory, best)).catch(() => undefined);
}

export async function checkMedia(input: string): Promise<string> {
  const file = await realpath(resolvePath(input));
  if (!(extensionOf(file) in TYPES))
    throw new Error(`${path.basename(file)} is not a supported video or audio file: ${Object.keys(TYPES).join(', ')}`);
  if (!(await stat(file)).isFile()) throw new Error(`${file} is not a file.`);
  return file;
}

/** Start and end (inclusive) of a `Range` header, null when it cannot be met, undefined to send everything. */
export function parseRange(header: string | undefined, size: number): [number, number] | null | undefined {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header ?? '');
  if (!match || (!match[1] && !match[2])) return undefined;
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
  return start <= end ? [start, end] : null;
}

/** Streams the file in the pieces the player asks for, so that long videos can be searched. */
export async function sendMedia(request: IncomingMessage, response: ServerResponse, file: string) {
  const { size } = await stat(file);
  const range = parseRange(request.headers.range, size);
  if (range === null) {
    response.writeHead(416, { 'Content-Range': `bytes */${size}` }).end();
    return;
  }
  const [start, end] = range ?? [0, size - 1];
  response.writeHead(range ? 206 : 200, {
    'Content-Type': TYPES[extensionOf(file)],
    'Content-Length': end - start + 1,
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'no-store',
    ...(range && { 'Content-Range': `bytes ${start}-${end}/${size}` }),
  });
  // The player drops the connection whenever it jumps to another place.
  await pipeline(createReadStream(file, { start, end: Math.max(start, end) }), response).catch(() => {});
}
