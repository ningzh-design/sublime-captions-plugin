/** A line for another program: times in seconds, text without markup. */
export interface HandoffLine {
  start: number;
  end: number;
  text: string;
}

export interface VideoFrame {
  width: number;
  height: number;
  /** Frames per second as a fraction, such as 30000/1001. */
  rate: [number, number];
}

/** For a file without a video, or one whose header cannot be read. */
export const DEFAULT_FRAME: VideoFrame = { width: 1920, height: 1080, rate: [30, 1] };

/** The rates Final Cut Pro has projects for. */
const RATES: [number, number][] = [
  [24000, 1001],
  [24, 1],
  [25, 1],
  [30000, 1001],
  [30, 1],
  [50, 1],
  [60000, 1001],
  [60, 1],
];

/** Phones record with a rate that is only nearly even. */
export const nearestRate = (perSecond: number): [number, number] =>
  RATES.reduce((best, rate) =>
    Math.abs(rate[0] / rate[1] - perSecond) < Math.abs(best[0] / best[1] - perSecond) ? rate : best,
  );

const WIDE = /[\u3000-\u30ff\u3400-\u9fff\uac00-\ud7af\uf900-\ufaff]/;

/** SRT and VTT may have markup and positions in the text, which other programs would show. */
export const withoutMarkup = (text: string) =>
  text
    .replace(/\{\\[^}]*\}/g, '')
    .replace(/<\/?(?:[biu]|font[^>]*)>/gi, '')
    .trim();

const escapeXml = (text: string) =>
  text
    // XML has no way to write these.
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const BASIC_TITLE = '.../Titles.localized/Bumper:Opener.localized/Basic Title.localized/Basic Title.moti';

/** A Final Cut Pro project with a title for each line, above an empty timeline. */
export function toFcpxml(lines: HandoffLine[], name: string, { width, height, rate }: VideoFrame): string {
  const [frames, seconds] = rate;
  // Everything has to start and end on a frame.
  const frameOf = (time: number) => Math.round((time * frames) / seconds);
  const time = (count: number) => (count === 0 ? '0s' : `${count * seconds}/${frames}s`);

  // Where each lane is free again. Lines that are shown together lie above each other.
  const lanes: number[] = [];
  const titles = lines.map(({ start, end, text }, index) => {
    const from = frameOf(start);
    const to = Math.max(from + 1, frameOf(end));
    const free = lanes.findIndex((until) => until <= from);
    const lane = free === -1 ? lanes.length : free;
    lanes[lane] = to;
    const font = WIDE.test(text) ? 'PingFang SC' : 'Helvetica Neue';
    return `            <title ref="r2" lane="${lane + 1}" offset="${time(from)}" duration="${time(to - from)}" name="${escapeXml(text.replace(/\s+/g, ' ').slice(0, 60))}">
              <text><text-style ref="ts${index + 1}">${escapeXml(text)}</text-style></text>
              <text-style-def id="ts${index + 1}"><text-style font="${font}" fontFace="Medium" fontSize="54" fontColor="1 1 1 1" shadowColor="0 0 0 0.75" shadowOffset="4 315" shadowBlurRadius="4" alignment="center"/></text-style-def>
              <adjust-transform position="0 -38"/>
            </title>`;
  });
  const duration = time(Math.max(1, ...lanes));

  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE fcpxml>
<fcpxml version="1.10">
  <resources>
    <format id="r1" frameDuration="${seconds}/${frames}s" width="${width}" height="${height}" colorSpace="1-1-1 (Rec. 709)"/>
    <effect id="r2" name="Basic Title" uid="${BASIC_TITLE}"/>
  </resources>
  <project name="${escapeXml(name)}">
    <sequence format="r1" duration="${duration}" tcStart="0s" tcFormat="NDF" audioLayout="stereo" audioRate="48k">
      <spine>
        <gap name="Gap" offset="0s" start="0s" duration="${duration}">
${titles.join('\n')}
        </gap>
      </spine>
    </sequence>
  </project>
</fcpxml>
`;
}

/** Only ASCII, as After Effects reads scripts in the encoding of the system. */
const literal = (text: string) =>
  JSON.stringify(text).replace(/[\u007f-\uffff]/g, (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`);

/** A script that adds a text layer for each line to the open composition of After Effects. */
export function toAfterEffects(lines: HandoffLine[]): string {
  const data = lines.map(({ start, end, text }) => {
    // Text layers break lines with a carriage return.
    return `    [${start}, ${end}, ${literal(text.replace(/\n/g, '\r'))}]`;
  });
  const font = lines.some(({ text }) => WIDE.test(text)) ? 'PingFangSC-Semibold' : 'HelveticaNeue-Bold';
  const zh = {
    open: '请先打开要加字幕的合成，再运行这个脚本。',
    late: ' 句字幕在合成结束之后，没有添加。',
  };

  return `// Subtitles for After Effects. Open the composition, then choose File > Scripts > Run Script File.
(function () {
  var lines = [
${data.join(',\n')}
  ];
  var isChinese = String($.locale).indexOf("zh") === 0;
  var comp = app.project ? app.project.activeItem : null;
  if (!(comp instanceof CompItem)) {
    alert(isChinese ? ${literal(zh.open)} : "Open the composition for the subtitles first, then run this script again.");
    return;
  }

  function onFrame(time) {
    return Math.round(time / comp.frameDuration) * comp.frameDuration;
  }

  var late = 0;
  app.beginUndoGroup("Subtitles");
  try {
    // New layers go on top, so the first line comes last.
    for (var i = lines.length - 1; i >= 0; i--) {
      var start = onFrame(lines[i][0]);
      var end = Math.max(onFrame(lines[i][1]), start + comp.frameDuration);
      if (start >= comp.duration - comp.frameDuration / 2) {
        late++;
        continue;
      }
      var layer = comp.layers.addText(lines[i][2]);
      layer.inPoint = start;
      layer.outPoint = Math.min(end, comp.duration);

      var source = layer.property("ADBE Text Properties").property("ADBE Text Document");
      var style = source.value;
      style.resetCharStyle();
      style.fontSize = Math.round(Math.min(comp.width, comp.height) * 0.05);
      style.applyFill = true;
      style.fillColor = [1, 1, 1];
      style.applyStroke = true;
      style.strokeColor = [0, 0, 0];
      style.strokeWidth = Math.max(1, Math.round(style.fontSize * 0.08));
      style.strokeOverFill = false;
      style.justification = ParagraphJustification.CENTER_JUSTIFY;
      try {
        style.font = "${font}";
      } catch (error) {
        // Without the font, the text keeps the one of the program.
      }
      source.setValue(style);

      // The bottom of the text stays in place, however many lines it has.
      var box = layer.sourceRectAtTime(start, false);
      var place = layer.property("ADBE Transform Group");
      place.property("ADBE Anchor Point").setValue([box.left + box.width / 2, box.top + box.height]);
      place.property("ADBE Position").setValue([comp.width / 2, comp.height * 0.92]);
    }
  } finally {
    app.endUndoGroup();
  }
  if (late > 0) {
    alert(late + (isChinese ? ${literal(zh.late)} : " lines start after the end of the composition and were not added."));
  }
})();
`;
}
