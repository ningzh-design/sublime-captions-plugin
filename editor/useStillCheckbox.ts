import React from 'react';

/**
 * The checkbox stands in the middle of its row, which grows below the text while a line is edited. This keeps it where it
 * was before.
 */
export function useStillCheckbox(isEditing: boolean) {
  const ref = React.useRef<HTMLButtonElement>(null);
  const top = React.useRef<number | null>(null);
  const wasEditing = React.useRef(false);
  // Asked for while the page still has the row as it was, and only for the line that opens.
  if (isEditing && !wasEditing.current) top.current = ref.current?.offsetTop ?? null;
  wasEditing.current = isEditing;
  const style: React.CSSProperties | undefined =
    isEditing && top.current !== null
      ? { alignSelf: 'flex-start', marginTop: `calc(${top.current}px - 0.375rem)` }
      : undefined;
  return { ref, style };
}
