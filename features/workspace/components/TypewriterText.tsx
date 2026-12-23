import React, { useEffect, useRef, useState } from 'react';

type Tick = (now: number) => void;

// One animation frame loop drives every animating row, instead of one loop per row.
const subscribers = new Set<Tick>();
let frameId: number | null = null;

const loop = (now: number) => {
  subscribers.forEach((tick) => tick(now));
  frameId = subscribers.size > 0 ? requestAnimationFrame(loop) : null;
};

const subscribe = (tick: Tick) => {
  subscribers.add(tick);
  if (frameId === null) frameId = requestAnimationFrame(loop);
  return () => {
    subscribers.delete(tick);
  };
};

interface TypewriterTextProps {
  text: string;
  /** Milliseconds per character. */
  speed?: number;
  onComplete?: () => void;
  className?: string;
}

/** Reveals text character by character. */
export const TypewriterText: React.FC<TypewriterTextProps> = ({ text, speed = 20, onComplete, className = '' }) => {
  const [visibleLength, setVisibleLength] = useState(0);
  const onCompleteRef = useRef(onComplete);
  onCompleteRef.current = onComplete;

  useEffect(() => {
    setVisibleLength(0);
    if (!text) return;

    let startedAt: number | null = null;
    let shown = 0;
    const unsubscribe = subscribe((now) => {
      startedAt ??= now;
      const next = Math.min(Math.floor((now - startedAt) / speed), text.length);
      // Re-render only when another character becomes visible.
      if (next !== shown) {
        shown = next;
        setVisibleLength(next);
      }
      if (next >= text.length) {
        unsubscribe();
        onCompleteRef.current?.();
      }
    });
    return unsubscribe;
  }, [text, speed]);

  return <span className={className}>{text.slice(0, visibleLength)}</span>;
};
