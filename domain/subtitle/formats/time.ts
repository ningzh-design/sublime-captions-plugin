/** Normalizes line endings and drops a leading byte order mark. */
export const normalizeNewlines = (content: string): string => content.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');

/**
 * Converts SRT, VTT or ASS timestamps to the internal `HH:MM:SS,mmm` form.
 * Accepts missing hours (`MM:SS.mmm`) and centiseconds (`H:MM:SS.cc`).
 */
export function normalizeTimestamp(value: string): string {
  const [clock, fraction = '0'] = value.trim().split(/[,.]/);
  const parts = clock.split(':');
  while (parts.length < 3) parts.unshift('0');
  const [hours, minutes, seconds] = parts.map((part) => part.padStart(2, '0'));
  const milliseconds = fraction.length === 2 ? `${fraction}0` : fraction.padEnd(3, '0').slice(0, 3);
  return `${hours}:${minutes}:${seconds},${milliseconds}`;
}

/** Internal timestamp to ASS (`H:MM:SS.cc`), which has no thousandths. */
export const toAssTimestamp = (value: string): string => value.replace(/^0(?=\d)/, '').replace(/,(\d\d)\d$/, '.$1');

/** Internal timestamp to VTT (`HH:MM:SS.mmm`). */
export const toVttTimestamp = (value: string): string => value.replace(',', '.');
