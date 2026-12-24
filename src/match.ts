/** Beyond this many comparisons, the lists are cut at lines that are in both only once. */
const MAX_CELLS = 4_000_000;
/** Shorter lines, such as “yes”, are said too often to tell where they went. */
const LEAST_MOVED = 4;

/** Where each value is that occurs once, from `from` up to `to`. */
function once(lines: string[], from: number, to: number): Map<string, number> {
  const places = new Map<string, number>();
  for (let i = from; i < to; i++) if (lines[i]) places.set(lines[i], places.has(lines[i]) ? -1 : i);
  places.forEach((place, line) => place === -1 && places.delete(line));
  return places;
}

/** The longest run of pairs that rises in both lists. The pairs come in the order of the second one. */
function rising(pairs: [number, number][]): [number, number][] {
  const tails: number[] = [];
  const previous: number[] = [];
  pairs.forEach(([a], index) => {
    let low = 0;
    let high = tails.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (pairs[tails[middle]][0] < a) low = middle + 1;
      else high = middle;
    }
    previous[index] = low > 0 ? tails[low - 1] : -1;
    tails[low] = index;
  });
  const found: [number, number][] = [];
  for (let at = tails.at(-1) ?? -1; at !== -1; at = previous[at]) found.push(pairs[at]);
  return found.reverse();
}

/**
 * Pairs the lines of two lists that are the same, in order, and then those that were moved. Empty lines have no pair.
 * Returns the place in `before` for places in `after`.
 */
export function matchLines(before: string[], after: string[]): Map<number, number> {
  const matches = new Map<number, number>();
  const pair = (a: number, b: number) => before[a] && matches.set(b, a);

  const compare = (fromA: number, toA: number, fromB: number, toB: number) => {
    while (fromA < toA && fromB < toB && before[fromA] === after[fromB]) pair(fromA++, fromB++);
    while (fromA < toA && fromB < toB && before[toA - 1] === after[toB - 1]) pair(--toA, --toB);
    const [height, width] = [toA - fromA, toB - fromB];
    if (height === 0 || width === 0) return;

    if (height * width > MAX_CELLS) {
      const places = once(before, fromA, toA);
      const common = [...once(after, fromB, toB)].flatMap(([line, b]): [number, number][] =>
        places.has(line) ? [[places.get(line)!, b]] : [],
      );
      let [a, b] = [fromA, fromB];
      const anchors = rising(common);
      for (const [nextA, nextB] of anchors) {
        compare(a, nextA, b, nextB);
        pair(nextA, nextB);
        [a, b] = [nextA + 1, nextB + 1];
      }
      if (anchors.length > 0) compare(a, toA, b, toB);
      return;
    }

    const row = width + 1;
    const lengths = new Uint16Array((height + 1) * row);
    for (let i = height - 1; i >= 0; i--)
      for (let j = width - 1; j >= 0; j--)
        lengths[i * row + j] =
          before[fromA + i] === after[fromB + j]
            ? lengths[(i + 1) * row + j + 1] + 1
            : Math.max(lengths[(i + 1) * row + j], lengths[i * row + j + 1]);
    for (let i = 0, j = 0; i < height && j < width;) {
      if (before[fromA + i] === after[fromB + j]) pair(fromA + i++, fromB + j++);
      else if (lengths[(i + 1) * row + j] >= lengths[i * row + j + 1]) i++;
      else j++;
    }
  };
  compare(0, before.length, 0, after.length);

  const used = new Set(matches.values());
  const restA = once(
    before.map((line, index) => (used.has(index) ? '' : line)),
    0,
    before.length,
  );
  const restB = once(
    after.map((line, index) => (matches.has(index) ? '' : line)),
    0,
    after.length,
  );
  restB.forEach((b, line) => {
    if (line.length >= LEAST_MOVED && restA.has(line)) matches.set(b, restA.get(line)!);
  });
  return matches;
}
