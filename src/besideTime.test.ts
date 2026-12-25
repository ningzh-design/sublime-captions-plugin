import { describe, expect, it } from 'vitest';
import { hasChromeControls, leftBesideTime, longestTime } from '../editor/besideTime';

describe('the button beside the time', () => {
  it('goes by the longest time the player shows', () => {
    expect(longestTime(10.9)).toBe('0:10 / 0:10');
    expect(longestTime(3452)).toBe('57:32 / 57:32');
    expect(longestTime(7052)).toBe('1:57:32 / 1:57:32');
  });

  it('stands there only where it stays clear of the sound button', () => {
    expect(leftBesideTime(340, 86)).toBe(136);
    expect(leftBesideTime(310, 86)).toBe(136);
    expect(leftBesideTime(309, 86)).toBeNull();
    expect(leftBesideTime(180, 67)).toBeNull();
  });

  it('knows the browsers with these controls', () => {
    const chrome = 'Mozilla/5.0 (Macintosh) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Safari/537.36';
    expect(hasChromeControls(chrome)).toBe(true);
    expect(hasChromeControls(`${chrome} Edg/150.0.0.0`)).toBe(false);
    expect(hasChromeControls(chrome.replace('Macintosh', 'Linux; Android 10'))).toBe(false);
    expect(hasChromeControls('Mozilla/5.0 (Macintosh) AppleWebKit/605.1.15 Version/26.0 Safari/605.1.15')).toBe(false);
  });
});
