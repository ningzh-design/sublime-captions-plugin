import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import { DEFAULT_FRAME, nearestRate, toAfterEffects, toFcpxml } from './handoff';
import { videoFrame } from './media';
import { CaptionSession } from './session';

const open = (name: string, content: string) => new CaptionSession(name, new TextEncoder().encode(content));
const SRT = `1
00:00:01,000 --> 00:00:02,000
<i>A & B</i> < C

2
00:00:01,500 --> 00:00:03,000
{\\an8}你好
"世界"

3
00:00:03,000 --> 00:00:04,000

`;

describe('Final Cut Pro', () => {
  const attributes = (xml: string, name: string) =>
    [...xml.matchAll(/<title [^>]*>/g)].map(([tag]) => new RegExp(` ${name}="([^"]*)"`).exec(tag)![1]);

  it('has a title for each line with text, and one above the other where they overlap', () => {
    const { content, lines } = open('a.srt', SRT).serialize('current', 'fcpxml');
    expect(lines).toBe(2);
    expect(content).toContain('>A &amp; B &lt; C<');
    expect(content).toContain('>你好\n&quot;世界&quot;<');
    expect(attributes(content, 'lane')).toEqual(['1', '2']);
    expect(content).toContain('<project name="a_proofread">');
  });

  it('puts every time on a frame, without gaps between lines that touch', () => {
    const rate: [number, number] = [30000, 1001];
    const lines = [
      { start: 0, end: 1.234, text: 'a' },
      { start: 1.234, end: 1.235, text: 'b' },
      { start: 1.3, end: 2, text: 'c' },
    ];
    const xml = toFcpxml(lines, 'x', { ...DEFAULT_FRAME, rate });
    expect(attributes(xml, 'offset')).toEqual(['0s', `${37 * 1001}/30000s`, `${39 * 1001}/30000s`]);
    expect(attributes(xml, 'duration').slice(0, 2)).toEqual([`${37 * 1001}/30000s`, '1001/30000s']);
    expect(attributes(xml, 'lane')).toEqual(['1', '1', '1']);
  });

  it('writes no characters that XML does not have', () => {
    expect(toFcpxml([{ start: 0, end: 1, text: 'a\u0001b' }], 'x', DEFAULT_FRAME)).toContain('>ab<');
  });
});

describe('After Effects', () => {
  /** Runs the script in a stand-in for After Effects. */
  function run(script: string, hasComposition = true) {
    class CompItem {
      width = 1920;
      height = 1080;
      duration = 2;
      frameDuration = 0.04;
      layers = {
        addText: (text: string) => {
          const values: Record<string, unknown> = {};
          const property = (name: string): object => ({
            property,
            value: { resetCharStyle: () => {} },
            setValue: (value: unknown) => (values[name] = value),
          });
          const layer = {
            text,
            inPoint: 0,
            outPoint: 2,
            values,
            property,
            sourceRectAtTime: () => ({ left: -10, top: -20, width: 20, height: 24 }),
          };
          layers.unshift(layer);
          return layer;
        },
      };
    }
    const layers: { text: string; inPoint: number; outPoint: number; values: Record<string, unknown> }[] = [];
    const alerts: string[] = [];
    let undoGroups = 0;
    vm.runInNewContext(script, {
      CompItem,
      $: { locale: 'zh_CN' },
      ParagraphJustification: { CENTER_JUSTIFY: 1 },
      alert: (message: string) => alerts.push(message),
      app: {
        project: { activeItem: hasComposition ? new CompItem() : null },
        beginUndoGroup: () => undoGroups++,
        endUndoGroup: () => undoGroups--,
      },
    });
    return { layers, alerts, undoGroups };
  }

  it('adds a layer for each line, in order, and says which are too late', () => {
    const script = toAfterEffects([
      { start: 0.01, end: 1, text: '你好\n“世界”' },
      { start: 1, end: 3, text: 'b' },
      { start: 2, end: 3, text: 'c' },
    ]);
    expect(script).toMatch(/^[\n\x20-\x7e]*$/);
    const { layers, alerts, undoGroups } = run(script);
    expect(layers.map(({ text, inPoint, outPoint }) => [text, inPoint, outPoint])).toEqual([
      ['你好\r“世界”', 0, 1],
      ['b', 1, 2],
    ]);
    expect(layers[0].values['ADBE Anchor Point']).toEqual([0, 4]);
    expect(alerts).toEqual(['1 句字幕在合成结束之后，没有添加。']);
    expect(undoGroups).toBe(0);
  });

  it('asks for a composition', () => {
    const { layers, alerts } = run(toAfterEffects([{ start: 0, end: 1, text: 'a' }]), false);
    expect(layers).toEqual([]);
    expect(alerts).toHaveLength(1);
  });
});

describe('videoFrame', () => {
  const box = (type: string, ...parts: Buffer[]) => {
    const body = Buffer.concat(parts);
    const header = Buffer.alloc(8);
    header.writeUInt32BE(body.length + 8);
    header.write(type, 4, 'latin1');
    return Buffer.concat([header, body]);
  };
  const numbers = (...values: number[]) => {
    const data = Buffer.alloc(values.length * 4);
    values.forEach((value, index) => data.writeInt32BE(value, index * 4));
    return data;
  };
  const track = (kind: string, matrix: number[], timescale: number, times: number[]) =>
    box(
      'trak',
      box('tkhd', numbers(...Array<number>(10).fill(0), ...matrix, 1920 * 65536, 1080 * 65536)),
      box(
        'mdia',
        box('mdhd', numbers(0, 0, 0, timescale, 0, 0)),
        box('hdlr', numbers(0, 0), Buffer.from(kind), numbers(0, 0, 0)),
        box('minf', box('stbl', box('stts', numbers(0, times.length / 2, ...times)))),
      ),
    );
  const save = (...tracks: Buffer[]) => {
    const file = path.join(mkdtempSync(path.join(tmpdir(), 'frame-')), 'a.mp4');
    writeFileSync(file, box('moov', ...tracks));
    return file;
  };

  it('reads the picture and not the sound, and turns upright video', async () => {
    const sound = track('soun', [1, 0, 0, 0, 1, 0, 0, 0, 1], 48000, [10, 1024]);
    const lying = track('vide', [65536, 0, 0, 0, 65536, 0, 0, 0, 1], 30000, [100, 1001]);
    const upright = track('vide', [0, 65536, 0, -65536, 0, 0, 0, 0, 1], 600, [50, 20, 50, 21, 50, 19]);
    expect(await videoFrame(save(sound, lying))).toEqual({ width: 1920, height: 1080, rate: [30000, 1001] });
    expect(await videoFrame(save(upright))).toEqual({ width: 1080, height: 1920, rate: [30, 1] });
    expect(await videoFrame(save(sound))).toBeUndefined();
  });

  it('knows the usual rates', () => {
    expect([23.976, 24, 25, 29.97, 59.94, 120].map((rate) => nearestRate(rate)[0])).toEqual([
      24000, 24, 25, 30000, 60000, 60,
    ]);
  });
});
