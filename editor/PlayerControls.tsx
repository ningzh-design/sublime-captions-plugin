import React from 'react';
import {
  Container,
  Controls,
  createPlayer,
  FullscreenButton,
  Gesture,
  Hotkey,
  MuteButton,
  PlaybackRateButton,
  PlayButton,
  Time,
  TimeSlider,
  VolumeSlider,
} from '@videojs/react';
import { createI18n } from '@videojs/react/i18n';
import '@videojs/react/i18n/locales/fr/register';
import '@videojs/react/i18n/locales/zh-CN/register';
import '@videojs/react/i18n/locales/zh-TW/register';
import { videoFeatures } from '@videojs/react/video';
import { PauseIcon, PlayIcon, PlusIcon } from '../components/ui/Icons';
import { IconButton } from '../components/ui/IconButton';
import { FollowIcon, FullscreenIcon, LeaveFullscreenIcon, MutedIcon, NextIcon, PreviousIcon, SoundIcon } from './icons';
import { stepLine } from './player';
import { useLanguage, useText } from './text';

// The parts come from Video.js, which brings what they do, their keys and their names. The look is all from here.
const { Player } = createPlayer({ features: videoFeatures });
/** Without a loader, only the languages imported above are in the bundle. */
const { I18nProvider } = createI18n();
const LOCALES = { en: 'en', zh: 'zh-CN', tw: 'zh-TW', fr: 'fr' } as const;

const RATES = [1, 1.25, 1.5, 2, 0.5, 0.75];

const buttonClasses =
  'flex-shrink-0 h-7 min-w-7 inline-flex items-center justify-center rounded-full text-white hover:bg-white/20 transition-colors';

/** On the picture: dark discs that turn white under the pointer, like the drop for a new line. */
const discClasses =
  'flex-shrink-0 inline-flex items-center justify-center rounded-full bg-slate-900/70 text-white hover:bg-white hover:text-slate-900 focus-visible:bg-white focus-visible:text-slate-900 transition-colors';

type ButtonProps = React.ComponentProps<'button'>;
/** Video.js names its buttons for screen readers; the same name is the tooltip. */
const named = (props: object, children: React.ReactNode) => {
  const { 'aria-label': label, ...rest } = props as ButtonProps;
  return (
    <button {...rest} aria-label={label} title={label}>
      {children}
    </button>
  );
};

/** The picture with everything on it. All of it goes along to the full screen. */
export const PlayerFrame: React.FC<{ className: string; children: React.ReactNode }> = ({ className, children }) => {
  const lang = useLanguage((state) => state.lang);
  return (
    <I18nProvider locale={LOCALES[lang]}>
      <Player>
        <Container data-player className={className}>
          {children}
          <Gesture type="tap" action="togglePaused" pointer="mouse" />
          <Gesture type="tap" action="toggleControls" pointer="touch" />
          <Hotkey keys="Space" action="togglePaused" />
          <Hotkey keys="ArrowLeft" action="seekStep" value={-5} />
          <Hotkey keys="ArrowRight" action="seekStep" value={5} />
        </Container>
      </Player>
    </I18nProvider>
  );
};

/** They show while the video stands still or is used. With `onAdd`, a button for a new line goes along with the dot. */
export const PlayerControls: React.FC<{
  hasPicture: boolean;
  onFind: () => void;
  onAdd?: () => void;
  addClassName?: string;
}> = ({ hasPicture, onFind, onAdd, addClassName = '' }) => {
  const text = useText();
  /** Play with the line before and the line after at its sides. */
  const steps = (classes: string, small: string, large: string, icon = 'w-6 h-6', playIcon = 'w-5 h-5') => (
    <>
      <IconButton label={text.previousLine} onClick={() => stepLine(-1)} className={`${classes} ${small}`}>
        <PreviousIcon className={icon} />
      </IconButton>
      <PlayButton
        className={`${classes} ${large}`}
        render={(props, { paused }) =>
          named(props, paused ? <PlayIcon className={playIcon} /> : <PauseIcon className={playIcon} />)
        }
      />
      <IconButton label={text.nextLine} onClick={() => stepLine(1)} className={`${classes} ${small}`}>
        <NextIcon className={icon} />
      </IconButton>
    </>
  );
  return (
    <Controls.Root visibility={hasPicture ? 'auto' : 'always'}>
      {hasPicture && (
        // In the middle of the picture that the bar leaves free, so the drop for a new line keeps clear of them.
        // They go by the width of the picture: the smallest upright video is 160px wide.
        <div className="absolute inset-x-0 top-0 bottom-12 flex items-center justify-center pointer-events-none [container-type:inline-size]">
          <div className="flex items-center gap-[min(28px,8cqw)] opacity-0 group-has-[.player-controls[data-visible]]/picture:opacity-100 group-has-[.player-controls[data-visible]]/picture:pointer-events-auto transition-opacity">
            {steps(
              discClasses,
              'w-[min(36px,20cqw)] aspect-square',
              'w-[min(64px,30cqw)] aspect-square',
              // The symbols fill half of their grid.
              'w-3/4 h-3/4',
              'w-1/2 h-1/2',
            )}
          </div>
        </div>
      )}
      <Controls.Content
        // The shade above the bar lets a press through to the picture and the buttons on it.
        className={`player-controls px-4 pb-1 ${
          hasPicture
            ? 'absolute inset-x-0 bottom-0 pt-10 bg-gradient-to-t from-black/80 to-transparent opacity-0 pointer-events-none data-[visible]:opacity-100 data-[visible]:[&>*]:pointer-events-auto transition-opacity'
            : ''
        }`}
      >
        <TimeSlider.Root className="group/slider relative h-5 flex items-center cursor-pointer touch-none select-none [--at:var(--media-slider-fill)] data-[dragging]:[--at:var(--media-slider-pointer)]">
          <TimeSlider.Track className="relative w-full h-1 rounded-full overflow-hidden bg-white/30">
            <TimeSlider.Buffer className="absolute inset-y-0 left-0 w-[var(--media-slider-buffer)] bg-white/30" />
            <TimeSlider.Fill className="absolute inset-y-0 left-0 w-[var(--at)] bg-white" />
          </TimeSlider.Track>
          <TimeSlider.Thumb className="absolute left-[var(--at)] w-3 h-3 -ml-1.5 rounded-full bg-white shadow" />
          {onAdd && (
            <IconButton
              label={text.addHere}
              onClick={onAdd}
              // The bar must not take the press for a jump to this place.
              onPointerDown={(event) => event.stopPropagation()}
              // A drop whose tip points at the dot. The room at both sides of the bar lets it follow to the ends.
              className={`${addClassName} group/add absolute bottom-full -mb-0.5 left-[var(--at)] -translate-x-1/2 w-7 h-[34px] pt-1.5 flex justify-center text-white hover:text-slate-900 focus-visible:text-slate-900 transition-colors`}
            >
              <svg
                aria-hidden="true"
                viewBox="0 0 28 34"
                className="absolute inset-0 fill-slate-900/70 group-hover/add:fill-white group-focus-visible/add:fill-white transition-colors"
              >
                <path d="M15 33a1.4 1.4 0 0 1-2 0L4 23.8a14 14 0 1 1 20 0Z" />
              </svg>
              <PlusIcon className="relative w-4 h-4" />
            </IconButton>
          )}
        </TimeSlider.Root>
        <div className="player-row -mx-2.5 flex items-center gap-0.5 text-l4 text-white">
          {!hasPicture && steps(buttonClasses, '', '')}
          <Time.Group className="player-time px-1 whitespace-nowrap tabular-nums">
            <Time.Value type="current" />
            <span className="player-duration">
              <Time.Separator> / </Time.Separator>
              <Time.Value type="duration" />
            </span>
          </Time.Group>
          {/* Beside the time, as it leads to the line of that time. */}
          <IconButton label={text.findLine} onClick={onFind} className={buttonClasses}>
            <FollowIcon className="w-4 h-4" />
          </IconButton>
          <span className="flex-1" />
          <PlaybackRateButton
            rates={RATES}
            className={`player-rate px-1.5 tabular-nums ${buttonClasses}`}
            render={(props, { rate }) => named(props, `${rate}×`)}
          />
          <div className="player-mute group/volume flex items-center">
            {/* The bar is the slider itself, so that the pointer and the dot agree. */}
            <div className="player-volume w-0 px-0 overflow-hidden group-hover/volume:w-16 group-hover/volume:px-2 group-focus-within/volume:w-16 group-focus-within/volume:px-2 transition-[width,padding]">
              <VolumeSlider.Root className="relative h-7 flex items-center cursor-pointer touch-none select-none">
                <VolumeSlider.Track className="relative w-full h-1 rounded-full overflow-hidden bg-white/30">
                  <VolumeSlider.Fill className="absolute inset-y-0 left-0 w-[var(--media-slider-fill)] bg-white" />
                </VolumeSlider.Track>
                <VolumeSlider.Thumb className="absolute left-[var(--media-slider-fill)] w-2.5 h-2.5 -ml-[5px] rounded-full bg-white" />
              </VolumeSlider.Root>
            </div>
            <MuteButton
              className={buttonClasses}
              render={(props, { muted, volumeLevel }) =>
                named(
                  props,
                  muted || volumeLevel === 'off' ? (
                    <MutedIcon className="w-4 h-4" />
                  ) : (
                    <SoundIcon className="w-4 h-4" />
                  ),
                )
              }
            />
          </div>
          {hasPicture && (
            <FullscreenButton
              className={buttonClasses}
              render={(props, { fullscreen }) =>
                named(
                  props,
                  fullscreen ? <LeaveFullscreenIcon className="w-4 h-4" /> : <FullscreenIcon className="w-4 h-4" />,
                )
              }
            />
          )}
        </div>
      </Controls.Content>
    </Controls.Root>
  );
};
