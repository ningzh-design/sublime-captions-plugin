import { useMemo } from 'react';
import { extentOf } from './selection';
import { useEditorStore } from './store';
import { useText } from './text';

/** What is selected, in words. `isBesideAll`: “All lines” stands next to it, so also all of them are a number. */
export function useSelectionName(ids: ReadonlySet<number>, isBesideAll = false): string {
  const text = useText();
  const cues = useEditorStore((state) => state.cues);
  const extent = useMemo(() => extentOf(cues, ids), [cues, ids]);
  if (extent.kind === 'one') return text.selectedLine.replace('{line}', extent.line);
  if (extent.kind === 'range') return text.selectedRange.replace('{from}', extent.from).replace('{to}', extent.to);
  if (extent.kind === 'all' && !isBesideAll) return text.selectedAll;
  return text.selectedCount.replace('{count}', String(extent.count));
}
