import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { create } from 'zustand';
import { IconButton } from '../components/ui/IconButton';
import { ExchangeIcon, FloatIcon, SlidersIcon } from './icons';
import { isTranslated, type Version } from '../src/versions';
import { chooseVideo, setMakesRoom, useMakesRoom } from './player';
import { savedCaptionStyle, saveCaptionStyle } from './preferences';
import { Segments, Select, Switch } from './StartForm';
import { useEditorStore } from './store';
import { saveLook } from './sync';
import { useText } from './text';
import { usePresence } from './usePresence';

/** In pixels. The first two are for the small window, the others for an enlarged one. */
const SIZES = { small: 12, normal: 14, large: 18, huge: 24 };

const SONGTI = '"Songti SC", "Songti TC", SimSun, PMingLiU';
/** Fonts that come with macOS and Windows; nothing is loaded. The first is the one of the editor. */
const FONTS = {
  sans: '',
  serif: SONGTI,
  kai: '"Kaiti SC", "Kaiti TC", KaiTi, DFKai-SB',
  rounded: '"Yuanti SC", "Yuanti TC", YouYuan',
};
const SANS = '"PingFang SC", "PingFang TC", "Microsoft YaHei", sans-serif';

const SERIF_FONTS = ['Georgia', 'Times New Roman', 'Palatino', 'Palatino Linotype', 'Baskerville', 'Didot', 'Rockwell'];
/** These only have Latin letters and digits: without serifs, with serifs, like a typewriter, by hand. Names are not translated. */
const LATIN_FONTS: string[] = [
  ...['Helvetica Neue', 'Arial', 'Avenir Next', 'Futura', 'Gill Sans', 'Optima', 'Segoe UI', 'Verdana'],
  ...['Trebuchet MS', 'DIN Alternate', 'DIN Condensed', 'Arial Rounded MT Bold', 'Arial Black', 'Impact'],
  ...SERIF_FONTS,
  ...['American Typewriter', 'Courier New', 'Menlo', 'Consolas'],
  ...['Comic Sans MS', 'Marker Felt', 'Chalkboard SE', 'Bradley Hand', 'Snell Roundhand', 'Segoe Script'],
];

/** What each choice shows, as a saved file would have it. */
const CONTENTS = {
  translation: 'current',
  both: 'translation-first',
  original: 'original',
} as const satisfies Record<string, Version>;

export interface CaptionStyle {
  /** Only counts once there is a translation. */
  content: keyof typeof CONTENTS;
  size: keyof typeof SIZES;
  position: 'below' | 'bottom' | 'top';
  /** One of `FONTS` or `LATIN_FONTS`. */
  font: string;
}

const isCommon = (font: string): font is keyof typeof FONTS => font in FONTS;
const isFont = (font: string) => isCommon(font) || LATIN_FONTS.includes(font);

const useStyle = create<CaptionStyle>()(() => {
  const saved = savedCaptionStyle() ?? {};
  return {
    content: saved.content && saved.content in CONTENTS ? saved.content : 'translation',
    size: saved.size && saved.size in SIZES ? saved.size : 'normal',
    position: saved.position === 'bottom' || saved.position === 'top' ? saved.position : 'below',
    font: [saved.font, saved.latin].find((font) => font && font !== 'sans' && isFont(font)) ?? 'sans',
  };
});

/** The style that was chosen in this browser, if any. */
export const chosenCaptionStyle = () => (savedCaptionStyle() ? useStyle.getState() : undefined);

/** Takes over the style that was chosen in another browser. */
export function setCaptionStyle(style: CaptionStyle) {
  useStyle.setState({ ...style, font: isFont(style.font) ? style.font : 'sans' });
  saveCaptionStyle(useStyle.getState());
}

const useHasTranslation = () => useEditorStore((state) => state.cues.some((cue) => !cue.deleted && isTranslated(cue)));

/** Which text of a line is shown with the video. */
export function useCaptionVersion(): Version {
  const content = useStyle((state) => state.content);
  return useHasTranslation() ? CONTENTS[content] : 'current';
}

/** How the line is shown with the video. It is only for watching here: subtitle files keep their own look. */
export function useCaptionStyle(): { position: CaptionStyle['position']; css: React.CSSProperties } {
  const { size, position, font } = useStyle();
  // The first font that has a character draws it, so Chinese comes from one that goes with the Latin letters.
  const family = isCommon(font) ? FONTS[font] : `"${font}"${SERIF_FONTS.includes(font) ? `, ${SONGTI}` : ''}`;
  return {
    position,
    css: { fontSize: SIZES[size], lineHeight: 1.4, ...(family && { fontFamily: `${family}, ${SANS}` }) },
  };
}

/** Browsers do not say whether a font is there. Without it, the text looks like the fallback, so it changes with that. */
function isInstalled(family: string, sample: string): boolean {
  const context = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  if (!context) return true;
  const draw = (fallback: string) => {
    context.clearRect(0, 0, 80, 40);
    context.font = `32px ${family}, ${fallback}`;
    context.fillText(sample, 2, 30);
    return context.getImageData(0, 0, 80, 40).data.join();
  };
  return draw('serif') === draw('sans-serif');
}

const PANEL_WIDTH = 288;
/** About its height with everything in it. */
const PANEL_HEIGHT = 356;
const GAP = 8;

/** All settings of the player behind one button, in a panel beside the window, where the line stays in view. */
export const PlayerSettings: React.FC<{
  windowRef: React.RefObject<HTMLElement | null>;
  /** Sound without a picture has the line in one place only. */
  hasPicture: boolean;
  /** Lets the picture float above other apps, where the browser can. */
  onFloat?: () => void;
  className: string;
}> = ({ windowRef, hasPicture, onFloat, className }) => {
  const text = useText();
  const style = useStyle();
  const hasTranslation = useHasTranslation();
  const makesRoom = useMakesRoom();
  const [side, setSide] = useState<'left' | 'right' | 'above' | 'over' | null>(null);
  /** Where the panel stands above or over the window, from its upper right corner, so that all of it is on the page. */
  const [offset, setOffset] = useState({ top: 0, right: 0 });
  const [isAtTop, setIsAtTop] = useState(false);
  const [fonts, setFonts] = useState(['sans']);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const isOpen = side !== null;
  const isShown = usePresence(isOpen);
  /** The closed panel fades out where it was. */
  const lastSide = useRef<NonNullable<typeof side>>('over');
  if (side) lastSide.current = side;

  useEffect(() => {
    if (!isOpen) return;
    const panel = panelRef.current;
    (panel?.querySelector<HTMLElement>('input:checked') ?? panel)?.focus({ preventScroll: true });
    const onOutside = ({ target }: Event) => {
      if (!panel?.contains(target as Node) && !buttonRef.current?.contains(target as Node)) setSide(null);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      event.preventDefault();
      setSide(null);
      buttonRef.current?.focus();
    };
    const close = () => setSide(null);
    window.addEventListener('resize', close);
    document.addEventListener('pointerdown', onOutside);
    document.addEventListener('focusin', onOutside);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('resize', close);
      document.removeEventListener('pointerdown', onOutside);
      document.removeEventListener('focusin', onOutside);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [isOpen]);

  const toggle = () => {
    if (isOpen) return setSide(null);
    const box = windowRef.current!.getBoundingClientRect();
    setOffset({
      top: Math.max(GAP - box.top, Math.min(5 * GAP, window.innerHeight - GAP - PANEL_HEIGHT - box.top)),
      right: Math.min(0, box.right - GAP - PANEL_WIDTH),
    });
    setIsAtTop(box.bottom < PANEL_HEIGHT + GAP);
    const room = PANEL_WIDTH + 2 * GAP;
    setSide(
      box.left >= room
        ? 'left'
        : window.innerWidth - box.right >= room
          ? 'right'
          : box.top >= PANEL_HEIGHT + GAP
            ? 'above'
            : 'over',
    );
    setFonts([
      ...Object.entries(FONTS).flatMap(([font, family]) => (!family || isInstalled(family, '永') ? [font] : [])),
      ...LATIN_FONTS.filter((font) => isInstalled(`"${font}"`, 'Rag')),
    ]);
  };

  const set = (change: Partial<CaptionStyle>) => {
    useStyle.setState(change);
    saveCaptionStyle(useStyle.getState());
    saveLook({ caption: useStyle.getState() });
  };

  const edge = isAtTop ? 'top-0' : 'bottom-0';
  // Each opens from the side of the button.
  const places = {
    left: `right-full mr-2 ${edge} ${isAtTop ? 'origin-top-right' : 'origin-bottom-right'}`,
    right: `left-full ml-2 ${edge} ${isAtTop ? 'origin-top-left' : 'origin-bottom-left'}`,
    above: 'right-[var(--panel-right)] bottom-full mb-2 origin-bottom-right',
    over: 'right-[var(--panel-right)] top-[var(--panel-top)] origin-top-right',
  };
  const action =
    'w-full h-9 px-2 flex items-center gap-2.5 rounded-lg text-left text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700/50 transition-colors';
  const row = 'flex items-center justify-between gap-3';
  const name = 'flex-shrink-0 text-slate-600 dark:text-slate-300';

  return (
    <>
      <IconButton
        ref={buttonRef}
        label={text.playerSettings}
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        onClick={toggle}
        className={`${className} ${isOpen ? 'bg-white/20 text-white' : ''}`}
      >
        <SlidersIcon />
      </IconButton>
      {/* A panel of the window, not of the bar with the button: it stands beside the whole window and has a look of its own. */}
      {isShown &&
        createPortal(
          <div
            ref={panelRef}
            inert={!isOpen}
            role="dialog"
            aria-label={text.playerSettings}
            tabIndex={-1}
            style={{ '--panel-top': `${offset.top}px`, '--panel-right': `${offset.right}px` } as React.CSSProperties}
            className={`appear absolute max-h-[calc(100dvh-1rem)] overflow-y-auto custom-scrollbar z-50 w-72 p-4 flex flex-col gap-2.5 rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 shadow-xl outline-none text-left text-l5 ${places[side ?? lastSide.current]}`}
          >
            <div
              role="group"
              aria-label={text.captionStyle}
              title={text.captionStyleHint}
              className="flex flex-col gap-2.5"
            >
              {hasTranslation && (
                <div className={row}>
                  <span className={name}>{text.captionContent}</span>
                  <div className="flex-1 max-w-52">
                    <Segments
                      isFitted
                      label={text.captionContent}
                      value={style.content}
                      options={(Object.keys(CONTENTS) as CaptionStyle['content'][]).map((content) => [
                        content,
                        text.captionContents[content],
                      ])}
                      onChange={(content) => set({ content: content as CaptionStyle['content'] })}
                    />
                  </div>
                </div>
              )}
              <div className={row}>
                <span className={name}>{text.captionSize}</span>
                <div className="flex-1 max-w-52">
                  <Segments
                    label={text.captionSize}
                    value={style.size}
                    options={(Object.keys(SIZES) as CaptionStyle['size'][]).map((size) => [
                      size,
                      text.captionSizes[size],
                    ])}
                    onChange={(size) => set({ size: size as CaptionStyle['size'] })}
                  />
                </div>
              </div>
              {hasPicture && (
                <div className={row}>
                  <span className={name}>{text.captionPosition}</span>
                  <div className="flex-1 max-w-52">
                    <Segments
                      label={text.captionPosition}
                      value={style.position}
                      options={(['top', 'bottom', 'below'] as const).map((place) => [
                        place,
                        text.captionPositions[place],
                      ])}
                      onChange={(position) => set({ position: position as CaptionStyle['position'] })}
                    />
                  </div>
                </div>
              )}
              {fonts.length > 1 && (
                <Select
                  label={text.captionFont}
                  value={fonts.includes(style.font) ? style.font : 'sans'}
                  options={fonts.map((font) => [font, isCommon(font) ? text.captionFonts[font] : font])}
                  onChange={(font) => set({ font })}
                />
              )}
            </div>
            {/* In a very narrow window there is no room to leave. */}
            <div className="max-[479px]:hidden" title={text.makeRoomHint}>
              <Switch label={text.makeRoom} checked={makesRoom} onChange={setMakesRoom} />
            </div>
            <div className="-mx-1 -mb-1 pt-1.5 border-t border-slate-200 dark:border-slate-700">
              <button
                type="button"
                aria-haspopup="menu"
                onClick={() => {
                  setSide(null);
                  chooseVideo(true);
                }}
                className={action}
              >
                <ExchangeIcon />
                {text.otherVideo}
              </button>
              {onFloat && (
                <button
                  type="button"
                  onClick={() => {
                    setSide(null);
                    onFloat();
                  }}
                  className={action}
                >
                  <FloatIcon />
                  {text.floatVideo}
                </button>
              )}
            </div>
          </div>,
          windowRef.current!,
        )}
    </>
  );
};
