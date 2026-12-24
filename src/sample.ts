const SAMPLE_BYTES = 64 * 1024;

/** The start, middle and end of a file. With its size, their hash tells recordings apart without reading them whole. */
export const sampleRanges = (size: number): [start: number, end: number][] =>
  [0, Math.floor((size - SAMPLE_BYTES) / 2), size - SAMPLE_BYTES].map((at) => {
    const start = Math.max(0, at);
    return [start, Math.min(size, start + SAMPLE_BYTES)];
  });
