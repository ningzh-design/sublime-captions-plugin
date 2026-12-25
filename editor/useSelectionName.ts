import { useMemo } from 'react';
import { extentOf } from './selection';
import { useEditorStore } from './store';
import { useText } from './text';

/** What is selected, in words. */
export function useSelectionName(ids: ReadonlySet<number>): string {
  const text = useText();
  const cues = useEditorStore((state) => state.cues);
  const extent = useMemo(() => extentOf(cues, ids), [cues, ids]);
  if (extent.kind === 'one') return text.selectedLine.replace('{line}', extent.line);
  if (extent.kind === 'range') return text.selectedRange.replace('{from}', extent.from).replace('{to}', extent.to);
  if (extent.kind === 'all') return text.selectedAll;
  return text.selectedCount.replace('{count}', String(extent.count));
}
