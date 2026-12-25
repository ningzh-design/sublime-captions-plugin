import { useEffect, useState } from 'react';

/** As long as the transitions of `appear` in styles.css. */
const TRANSITION_MS = 200;

/**
 * Whether something that opens and closes is in the page: also for the moment in which it fades out. It gets the class
 * `appear`, and `inert` as soon as it is closed, so that nothing can be pressed in it any more.
 */
export function usePresence(isOpen: boolean) {
  const [isShown, setIsShown] = useState(isOpen);
  if (isOpen && !isShown) setIsShown(true);

  useEffect(() => {
    if (isOpen || !isShown) return;
    const isStill = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const timer = setTimeout(() => setIsShown(false), isStill ? 0 : TRANSITION_MS);
    return () => clearTimeout(timer);
  }, [isOpen, isShown]);

  return isOpen || isShown;
}
