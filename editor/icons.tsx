import React from 'react';

/**
 * The icons that only the plugin has; the rest come from components/ui/Icons.tsx. One look for all: a 24 grid, lines of 2
 * with round ends, 16px unless the caller says otherwise.
 */
const icon = (path: string, strokeWidth = 2) => {
  const Icon: React.FC<{ className?: string }> = ({ className }) => (
    <svg
      aria-hidden="true"
      focusable="false"
      fill="none"
      viewBox="0 0 24 24"
      strokeWidth={strokeWidth}
      stroke="currentColor"
      className={className}
    >
      <path strokeLinecap="round" strokeLinejoin="round" d={path} />
    </svg>
  );
  return Icon;
};

/**
 * Leads to the chat with the AI client, where a row of the menu goes on. “chat_paste_go_2” of Google's Material Symbols
 * (rounded, 20px, Apache License 2.0), which are filled shapes on a grid of their own.
 */
export const ToChatIcon: React.FC<{ className?: string }> = ({ className }) => (
  <svg aria-hidden="true" focusable="false" fill="currentColor" viewBox="0 -960 960 960" className={className}>
    <path d="M728-252H612.41q-15.48 0-25.94-10.29Q576-272.58 576-287.79t10.47-25.71q10.46-10.5 25.94-10.5H728l-31-32q-11-11-11-25t10.93-25q10.93-11 25.5-11t25.16 10.78l91.82 93.44Q850-302 850-288q0 14-10.59 24.78l-91.82 93.44Q737-159 722.43-159t-25.5-11Q686-181 686-195t11-25l31-32Zm-464-12-89 89q-8 8-19.5 3.83Q144-175.33 144-187v-508.59Q144-726 165.16-747q21.16-21 50.88-21h432.24Q678-768 699-746.85T720-696v130q0 15.3-10.29 25.65Q699.42-530 684.21-530t-25.71-10.35Q648-550.7 648-566v-130H216v360h228q15.3 0 25.65 10.29Q480-315.42 480-300.21t-10.35 25.71Q459.3-264 444-264H264Zm-48-72v-360 360Z" />
  </svg>
);
/** Something to decide. The exclamation mark is only for what failed. */
export const QuestionIcon = icon(
  'M9.879 7.519c1.171-1.025 3.071-1.025 4.242 0 1.172 1.025 1.172 2.687 0 3.712-.203.179-.43.326-.67.442-.745.361-1.45.999-1.45 1.827v.75M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Zm-9 5.25h.01',
);
/** Something goes on. It looks like the ring in the progress button, and stands still with less motion. */
export const BusyIcon: React.FC<{ className?: string }> = ({ className = '' }) => (
  <svg
    aria-hidden="true"
    focusable="false"
    fill="none"
    viewBox="0 0 18 18"
    strokeWidth="2.5"
    className={`${className} animate-spin [animation-duration:1.4s]`}
  >
    <circle cx="9" cy="9" r="7" className="stroke-slate-300 dark:stroke-slate-600" />
    <path d="M9 2a7 7 0 0 1 7 7" stroke="currentColor" strokeLinecap="round" />
  </svg>
);
export const ClockIcon = icon('M12 6v6h4.5m4.5 0a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z');
/** Where a line starts and ends, like the in and out marks of video editors. The brackets are also the keys for it. */
export const StartMarkIcon = icon('M9 4H4v16h5M12 8v8l7-4Z');
export const EndMarkIcon = icon('M15 4h5v16h-5M12 8v8l-7-4Z');
export const SwapIcon = icon('M7.5 21 3 16.5m0 0L7.5 12M3 16.5h13.5m0-13.5L21 7.5m0 0L16.5 12M21 7.5H7.5');
/** A list with one item ticked: wordings to choose from. */
export const ChoicesIcon = icon('M11 6h10M11 12h10M11 18h10M3 6l1.5 1.5L7.5 4.5M4.5 12h.01M4.5 18h.01', 2.5);
export const ScissorsIcon = icon(
  'M8.6 8.1 20 19M8.6 15.9 20 5M9 6a3 3 0 1 1-6 0 3 3 0 0 1 6 0Zm0 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z',
);
export const CharacterIcon = icon(
  'm10.5 21 5.25-11.25L21 21m-9-3h7.5M3 5.621a48.474 48.474 0 0 1 6-.371m0 0c1.12 0 2.233.038 3.334.114M9 5.25V3m3.334 2.364C11.176 10.658 7.69 15.08 3 17.502m9.334-12.138c.896.061 1.785.147 2.666.257m-4.589 8.495a18.023 18.023 0 0 1-3.827-5.802',
);
export const DotsIcon = icon('M5 17h.01M12 17h.01M19 17v.5L17.5 20', 3);
export const EraseIcon = icon(
  'M12 9.75 14.25 12m0 0 2.25 2.25M14.25 12l2.25-2.25M14.25 12 12 14.25m-2.58 4.92-6.374-6.375a1.125 1.125 0 0 1 0-1.59L9.42 4.83c.21-.211.497-.33.795-.33H19.5a2.25 2.25 0 0 1 2.25 2.25v10.5a2.25 2.25 0 0 1-2.25 2.25h-9.284c-.298 0-.585-.119-.795-.33Z',
);
/** Corners, unlike the arrows that make the window of the video larger. */
/**
 * A step to the line before or after: a hop from one stretch of the progress bar to the one beside it. Drawn for this, as
 * the icons of music players stand for another file or for winding.
 */
const StepIcon: React.FC<{ className?: string; isBack?: boolean }> = ({ className, isBack }) => (
  <svg aria-hidden="true" focusable="false" viewBox="0 0 24 24" fill="currentColor" className={className}>
    <g transform={isBack ? undefined : 'matrix(-1 0 0 1 24 0)'} stroke="currentColor" strokeLinejoin="round">
      <rect x="3" y="17.5" width="7" height="2.5" rx="1.25" stroke="none" />
      <rect x="14" y="17.5" width="7" height="2.5" rx="1.25" stroke="none" opacity=".45" />
      <path d="M17.5 13.5v-2a5.5 5.5 0 0 0-11 0" fill="none" strokeWidth="2" strokeLinecap="round" />
      <path d="M4.1 11.6h4.8L6.5 14.6Z" strokeWidth="1.5" />
    </g>
  </svg>
);
export const PreviousIcon: React.FC<{ className?: string }> = ({ className }) => (
  <StepIcon isBack className={className} />
);
export const NextIcon: React.FC<{ className?: string }> = ({ className }) => <StepIcon className={className} />;
export const FullscreenIcon = icon('M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5');
export const LeaveFullscreenIcon = icon('M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5');
export const SoundIcon = icon(
  'M19.114 5.636a9 9 0 0 1 0 12.728M16.463 8.288a5.25 5.25 0 0 1 0 7.424M6.75 8.25l4.72-4.72a.75.75 0 0 1 1.28.53v15.88a.75.75 0 0 1-1.28.53l-4.72-4.72H4.51c-.88 0-1.704-.507-1.938-1.354A9.009 9.009 0 0 1 2.25 12c0-.83.112-1.633.322-2.396C2.806 8.756 3.63 8.25 4.51 8.25H6.75Z',
);
export const MutedIcon = icon(
  'M17.25 9.75 19.5 12m0 0 2.25 2.25M19.5 12l2.25-2.25M19.5 12l-2.25 2.25m-10.5-6 4.72-4.72a.75.75 0 0 1 1.28.53v15.88a.75.75 0 0 1-1.28.53l-4.72-4.72H4.51c-.88 0-1.704-.507-1.938-1.354A9.009 9.009 0 0 1 2.25 12c0-.83.112-1.633.322-2.396C2.806 8.756 3.63 8.25 4.51 8.25H6.75Z',
);
/**
 * Back to the line the AI is at, and on with it, as on a map. Not an arrow: that line can be above or below, and an arrow
 * down looks like a download. “my_location” of Material Symbols (rounded).
 */
export const FollowIcon: React.FC<{ className?: string }> = ({ className }) => (
  <svg aria-hidden="true" focusable="false" fill="currentColor" viewBox="0 -960 960 960" className={className}>
    <path d="M440-82v-40q-125-14-214.5-103.5T122-440H82q-17 0-28.5-11.5T42-480q0-17 11.5-28.5T82-520h40q14-125 103.5-214.5T440-838v-40q0-17 11.5-28.5T480-918q17 0 28.5 11.5T520-878v40q125 14 214.5 103.5T838-520h40q17 0 28.5 11.5T918-480q0 17-11.5 28.5T878-440h-40q-14 125-103.5 214.5T520-122v40q0 17-11.5 28.5T480-42q-17 0-28.5-11.5T440-82Zm238-200q82-82 82-198t-82-198q-82-82-198-82t-198 82q-82 82-82 198t82 198q82 82 198 82t198-82Zm-311-85q-47-47-47-113t47-113q47-47 113-47t113 47q47 47 47 113t-47 113q-47 47-113 47t-113-47Zm169.5-56.5Q560-447 560-480t-23.5-56.5Q513-560 480-560t-56.5 23.5Q400-513 400-480t23.5 56.5Q447-400 480-400t56.5-23.5ZM480-480Z" />
  </svg>
);

export const FolderIcon: React.FC = () => (
  <svg
    aria-hidden="true"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth={2}
    className="w-4 h-4 flex-shrink-0"
  >
    <path
      strokeLinecap="round"
      strokeLinejoin="round"
      d="M3 18V6.5A1.5 1.5 0 0 1 4.5 5H9l2.5 3h8A1.5 1.5 0 0 1 21 9.5V18a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18Z"
    />
  </svg>
);

/**
 * A plus asks for a video; filled and green, there is one. The shape says it too, not only the colour. Two icons of Material
 * Symbols (rounded, video_call and videocam), which have the same outline, so one fades into the other. Darker on the grey
 * ground that the button has while the video is on screen.
 */
export const VideoIcon: React.FC<{ isLinked: boolean; isOpen: boolean }> = ({ isLinked, isOpen }) => {
  const colour = isOpen ? 'text-primary-800 dark:text-primary-200' : 'text-primary-600 dark:text-primary-400';
  return (
    <svg
      aria-hidden="true"
      viewBox="0 -960 960 960"
      fill="currentColor"
      className={`w-[18px] h-[18px] flex-shrink-0 transition-colors duration-200 ease-out ${isLinked ? colour : ''}`}
    >
      <path
        className={`transition-opacity duration-200 ease-out ${isLinked ? 'opacity-0' : ''}`}
        d="M360-440v80q0 17 11.5 28.5T400-320q17 0 28.5-11.5T440-360v-80h80q17 0 28.5-11.5T560-480q0-17-11.5-28.5T520-520h-80v-80q0-17-11.5-28.5T400-640q-17 0-28.5 11.5T360-600v80h-80q-17 0-28.5 11.5T240-480q0 17 11.5 28.5T280-440h80ZM160-160q-33 0-56.5-23.5T80-240v-480q0-33 23.5-56.5T160-800h480q33 0 56.5 23.5T720-720v180l126-126q10-10 22-5t12 19v344q0 14-12 19t-22-5L720-420v180q0 33-23.5 56.5T640-160H160Zm0-80h480v-480H160v480Z"
      />
      <path
        className={`transition-opacity duration-200 ease-out ${isLinked ? '' : 'opacity-0'}`}
        d="M160-160q-33 0-56.5-23.5T80-240v-480q0-33 23.5-56.5T160-800h480q33 0 56.5 23.5T720-720v180l126-126q10-10 22-5t12 19v344q0 14-12 19t-22-5L720-420v180q0 33-23.5 56.5T640-160H160Z"
      />
    </svg>
  );
};

/** Out to the user's own browser, or into the one of the AI client. */
export const MoveIcon: React.FC<{ to: 'external' | 'built-in' }> = ({ to }) => (
  <svg
    aria-hidden="true"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth={2}
    strokeLinecap="round"
    strokeLinejoin="round"
    className="w-4 h-4 flex-shrink-0"
  >
    {to === 'external' ? (
      <path d="M14 4h6v6m0-6-9 9m-1-8H6a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2v-4" />
    ) : (
      <path d="M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Zm8 0v16m-7-8h4m-1.5-1.5L10 12l-1.5 1.5" />
    )}
  </svg>
);

export const MoreIcon: React.FC = () => (
  <svg aria-hidden="true" viewBox="0 0 24 24" fill="currentColor" className="w-4 h-4 flex-shrink-0">
    <circle cx="4" cy="12" r="2" />
    <circle cx="12" cy="12" r="2" />
    <circle cx="20" cy="12" r="2" />
  </svg>
);

export const SlidersIcon: React.FC = () => (
  <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" className="w-4 h-4 flex-shrink-0">
    <path strokeWidth={2} strokeLinecap="round" d="M3 7h8m6 0h4M3 17h4m6 0h8" />
    <circle cx="14" cy="7" r="3" strokeWidth={2} />
    <circle cx="10" cy="17" r="3" strokeWidth={2} />
  </svg>
);

export const ExchangeIcon: React.FC = () => (
  <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" className="w-4 h-4 flex-shrink-0">
    <path strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" d="M4 8h15m-4-4 4 4-4 4M20 16H5m4-4-4 4 4 4" />
  </svg>
);

export const FloatIcon: React.FC = () => (
  <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" className="w-4 h-4 flex-shrink-0">
    <path
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      d="M21 10V6a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h5"
    />
    <rect x="13" y="13" width="9" height="7" rx="1.5" fill="currentColor" stroke="none" />
  </svg>
);

export const GitHubIcon: React.FC = () => (
  <svg aria-hidden="true" focusable="false" fill="currentColor" viewBox="0 0 24 24" className="w-4 h-4">
    <path d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12" />
  </svg>
);

/** The letters of the icon of ningzh.design, in one colour. */
export const PortfolioIcon: React.FC = () => (
  <svg aria-hidden="true" focusable="false" fill="currentColor" viewBox="2.4 7.4 28.2 19" className="w-auto h-3">
    <path
      transform="translate(0.908 26.351) scale(0.02685 -0.02685)"
      d="M421 700V426L248 700H59V0H180V567H188L421 220V0H542V700Z"
    />
    <path
      transform="translate(15.946 26.351) scale(0.02685 -0.02685)"
      d="M58 700V587H421V542L323 438L335 430H179V318H204L58 166V0H542V113H179V131L354 312L344 318H482V430H472L542 505V700Z"
    />
  </svg>
);
