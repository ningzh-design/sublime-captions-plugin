import { useEffect, useRef, RefObject } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';

type SetSelectedIds = (value: Set<number> | ((prev: Set<number>) => Set<number>)) => void;

interface UseCueSelectionParams {
  displayedIds: number[];
  selectedIds: Set<number>;
  setSelectedIds: SetSelectedIds;
  scrollContainerRef: RefObject<HTMLElement | null>;
}

const getIdsBetween = (ids: number[], fromId: number, toId: number): number[] => {
  const fromIndex = ids.indexOf(fromId);
  const toIndex = ids.indexOf(toId);
  if (fromIndex === -1 || toIndex === -1) return [toId];
  const start = Math.min(fromIndex, toIndex);
  const end = Math.max(fromIndex, toIndex);
  return ids.slice(start, end + 1);
};

export function useCueSelection({
  displayedIds,
  selectedIds,
  setSelectedIds,
  scrollContainerRef,
}: UseCueSelectionParams) {
  const displayedIdsRef = useRef<number[]>(displayedIds);
  useEffect(() => {
    displayedIdsRef.current = displayedIds;
  }, [displayedIds]);

  // Drag selection state
  const isDraggingRef = useRef(false);
  const dragModeRef = useRef<'select' | 'deselect'>('select');
  const lastClickedIdRef = useRef<number | null>(null);
  const dragInitialSelectedRef = useRef<Set<number>>(new Set());
  const dragPathRef = useRef<number[]>([]);
  const dragMousePosRef = useRef<{ x: number; y: number } | null>(null);
  const dragLastCueIdRef = useRef<number | null>(null);
  const autoScrollRafRef = useRef<number | null>(null);
  const autoScrollOutsideStartRef = useRef<number | null>(null); // timestamp when mouse first went outside

  // Auto-scroll tuning
  const AUTO_SCROLL_BASE_SPEED = 1; // minimum px/frame when just outside the edge
  const AUTO_SCROLL_MAX_SPEED = 50; // absolute max px/frame
  const AUTO_SCROLL_ACCEL_DISTANCE = 150; // px of distance over which distance-factor reaches 1
  const AUTO_SCROLL_TIME_RAMP_MS = 2500; // ms over which time-multiplier ramps from 1× to max
  const AUTO_SCROLL_TIME_MAX_MULT = 3; // max time-based multiplier

  const applySelection = (id: number, select: boolean) => {
    setSelectedIds((prev) => {
      if (prev.has(id) === select) return prev;
      const next = new Set(prev);
      if (select) next.add(id);
      else next.delete(id);
      return next;
    });
  };

  const applyDragSelection = (id: number) => {
    const path = dragPathRef.current;
    const initialSelected = dragInitialSelectedRef.current;
    const isSelectMode = dragModeRef.current === 'select';
    const lastId = dragLastCueIdRef.current;

    const existingIndex = path.indexOf(id);

    if (existingIndex !== -1 && existingIndex < path.length - 1) {
      // Backtracking
      const removedIds = path.slice(existingIndex + 1);
      dragPathRef.current = path.slice(0, existingIndex + 1);
      dragLastCueIdRef.current = id;

      setSelectedIds((prev) => {
        const next = new Set(prev);
        for (const removedId of removedIds) {
          if (initialSelected.has(removedId)) next.add(removedId);
          else next.delete(removedId);
        }
        return next;
      });
      return;
    }

    if (existingIndex === -1) {
      // Forward
      let idsToProcess = [id];
      if (lastId !== null && lastId !== id) {
        const betweenIds = getIdsBetween(displayedIdsRef.current, lastId, id);
        idsToProcess = betweenIds.filter((bid) => !path.includes(bid));
      }
      if (idsToProcess.length > 0) {
        for (const pid of idsToProcess) {
          if (!path.includes(pid)) path.push(pid);
        }
        dragLastCueIdRef.current = id;
        setSelectedIds((prev) => {
          const next = new Set(prev);
          for (const pid of idsToProcess) {
            if (isSelectMode) next.add(pid);
            else next.delete(pid);
          }
          return next;
        });
      }
    }
  };

  // Find the cue row under (or nearest to) the mouse and apply drag selection
  const selectCueUnderMouse = () => {
    if (!dragMousePosRef.current) return;
    const { x, y } = dragMousePosRef.current;
    const container = scrollContainerRef.current;
    if (!container) return;

    const rect = container.getBoundingClientRect();
    // Clamp the y to within the container so elementFromPoint hits a valid row
    const clampedY = Math.max(rect.top + 2, Math.min(rect.bottom - 2, y));
    const target = document.elementFromPoint(x, clampedY);
    const row = (target as HTMLElement | null)?.closest?.('[data-cue-id]') as HTMLElement | null;
    if (row) {
      const idStr = row.getAttribute('data-cue-id');
      if (idStr) {
        const id = parseInt(idStr, 10);
        if (!isNaN(id)) applyDragSelection(id);
      }
    }
  };

  // Auto-scroll rAF loop with distance + time-based acceleration
  const startAutoScroll = () => {
    autoScrollOutsideStartRef.current = null;
    // Disable CSS scroll-smooth so scrollTop assignments take effect instantly
    const container = scrollContainerRef.current;
    if (container) container.style.scrollBehavior = 'auto';

    const tick = () => {
      if (!isDraggingRef.current) {
        autoScrollRafRef.current = null;
        autoScrollOutsideStartRef.current = null;
        // Restore smooth scrolling
        const c = scrollContainerRef.current;
        if (c) c.style.scrollBehavior = '';
        return;
      }
      const container = scrollContainerRef.current;
      const pos = dragMousePosRef.current;
      if (container && pos) {
        const rect = container.getBoundingClientRect();
        let distance = 0;
        let direction = 0;

        if (pos.y < rect.top) {
          distance = rect.top - pos.y;
          direction = -1; // scroll up
        } else if (pos.y > rect.bottom) {
          distance = pos.y - rect.bottom;
          direction = 1; // scroll down
        }

        if (direction !== 0) {
          // Track when the mouse first went outside for time-ramp
          const now = performance.now();
          if (autoScrollOutsideStartRef.current === null) {
            autoScrollOutsideStartRef.current = now;
          }
          const dwellMs = now - autoScrollOutsideStartRef.current;

          // Distance factor: ramps from 0→1 over AUTO_SCROLL_ACCEL_DISTANCE px
          const distanceFactor = Math.min(1, distance / AUTO_SCROLL_ACCEL_DISTANCE);

          // Time factor: ramps from 1× to AUTO_SCROLL_TIME_MAX_MULT over AUTO_SCROLL_TIME_RAMP_MS
          const timeProgress = Math.min(1, dwellMs / AUTO_SCROLL_TIME_RAMP_MS);
          const timeFactor = 1 + (AUTO_SCROLL_TIME_MAX_MULT - 1) * timeProgress;

          // Combined speed: base + distance-scaled portion, multiplied by time factor
          const speed = Math.min(
            AUTO_SCROLL_MAX_SPEED,
            (AUTO_SCROLL_BASE_SPEED + (AUTO_SCROLL_MAX_SPEED - AUTO_SCROLL_BASE_SPEED) * distanceFactor) * timeFactor,
          );

          container.scrollTop += direction * speed;
          selectCueUnderMouse();
        } else {
          // Mouse is back inside the container — reset dwell timer
          autoScrollOutsideStartRef.current = null;
        }
      }
      autoScrollRafRef.current = requestAnimationFrame(tick);
    };
    // Cancel any existing loop before starting new one
    if (autoScrollRafRef.current !== null) {
      cancelAnimationFrame(autoScrollRafRef.current);
    }
    autoScrollRafRef.current = requestAnimationFrame(tick);
  };

  const stopAutoScroll = () => {
    if (autoScrollRafRef.current !== null) {
      cancelAnimationFrame(autoScrollRafRef.current);
      autoScrollRafRef.current = null;
    }
    autoScrollOutsideStartRef.current = null;
    // Restore smooth scrolling
    const container = scrollContainerRef.current;
    if (container) container.style.scrollBehavior = '';
  };

  const handlePointerDown = (e: ReactPointerEvent, id: number, isSelected: boolean) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const target = e.target as HTMLElement;
    if (target.setPointerCapture) target.setPointerCapture(e.pointerId);

    isDraggingRef.current = true;
    document.body.style.userSelect = 'none';
    (document.body.style as CSSStyleDeclaration & { webkitUserSelect?: string }).webkitUserSelect = 'none';

    dragInitialSelectedRef.current = new Set(selectedIds);
    dragPathRef.current = [id];
    dragMousePosRef.current = { x: e.clientX, y: e.clientY };
    dragLastCueIdRef.current = id;

    dragModeRef.current = isSelected ? 'deselect' : 'select';
    applySelection(id, dragModeRef.current === 'select');

    // Start auto-scroll loop
    startAutoScroll();
  };

  const handlePointerUp = (e: ReactPointerEvent) => {
    const target = e.target as HTMLElement;
    if (target.releasePointerCapture) target.releasePointerCapture(e.pointerId);
    isDraggingRef.current = false;
    stopAutoScroll();
    document.body.style.userSelect = '';
    (document.body.style as CSSStyleDeclaration & { webkitUserSelect?: string }).webkitUserSelect = '';
    dragPathRef.current = [];
    dragInitialSelectedRef.current = new Set();
    dragMousePosRef.current = null;
    dragLastCueIdRef.current = null;
  };

  const handlePointerMove = (e: ReactPointerEvent) => {
    if (!isDraggingRef.current) return;
    if (e.pointerType !== 'touch' && e.buttons === 0) {
      handlePointerUp(e);
      return;
    }
    dragMousePosRef.current = { x: e.clientX, y: e.clientY };
    const target = document.elementFromPoint(e.clientX, e.clientY);
    const row = (target as HTMLElement | null)?.closest?.('[data-cue-id]') as HTMLElement | null;
    if (row) {
      const idStr = row.getAttribute('data-cue-id');
      if (idStr) {
        const id = parseInt(idStr, 10);
        if (!isNaN(id)) applyDragSelection(id);
      }
    }
  };

  const handleDragEnter = (id: number) => {
    if (isDraggingRef.current) applyDragSelection(id);
  };

  const handleRowPointerDown = (e: ReactPointerEvent, cueId: number, isSelected: boolean) => {
    if (e.button !== 0) return;

    // Shift Click range select
    if (e.shiftKey) {
      e.preventDefault();
      const anchorId = lastClickedIdRef.current;
      const ids = displayedIdsRef.current;
      const anchorIndex = anchorId !== null ? ids.indexOf(anchorId) : -1;
      const targetIndex = ids.indexOf(cueId);
      const targetState = !isSelected;

      if (anchorIndex !== -1 && targetIndex !== -1) {
        const start = Math.min(anchorIndex, targetIndex);
        const end = Math.max(anchorIndex, targetIndex);
        setSelectedIds((prev) => {
          const next = new Set(prev);
          for (let i = start; i <= end; i++) {
            const id = ids[i];
            if (targetState) next.add(id);
            else next.delete(id);
          }
          return next;
        });
      } else {
        applySelection(cueId, targetState);
      }
      lastClickedIdRef.current = cueId;
      return;
    }

    lastClickedIdRef.current = cueId;
    handlePointerDown(e, cueId, isSelected);
  };

  // Global end listener (mouseup / touchend / blur)
  // Window listeners below are bound once; they call the latest logic through these refs.
  const applyDragSelectionRef = useRef(applyDragSelection);
  applyDragSelectionRef.current = applyDragSelection;
  const stopAutoScrollRef = useRef(stopAutoScroll);
  stopAutoScrollRef.current = stopAutoScroll;

  useEffect(() => {
    const handleGlobalEnd = () => {
      isDraggingRef.current = false;
      stopAutoScrollRef.current();
      document.body.style.userSelect = '';
      (document.body.style as CSSStyleDeclaration & { webkitUserSelect?: string }).webkitUserSelect = '';
      dragPathRef.current = [];
      dragInitialSelectedRef.current = new Set();
      dragMousePosRef.current = null;
      dragLastCueIdRef.current = null;
    };
    window.addEventListener('mouseup', handleGlobalEnd);
    window.addEventListener('touchend', handleGlobalEnd);
    window.addEventListener('blur', handleGlobalEnd);
    return () => {
      window.removeEventListener('mouseup', handleGlobalEnd);
      window.removeEventListener('touchend', handleGlobalEnd);
      window.removeEventListener('blur', handleGlobalEnd);
      stopAutoScrollRef.current();
    };
  }, []);

  // Scroll-while-dragging
  useEffect(() => {
    const handleScrollDuringDrag = () => {
      if (!isDraggingRef.current || !dragMousePosRef.current) return;
      const { x, y } = dragMousePosRef.current;
      const target = document.elementFromPoint(x, y);
      const row = (target as HTMLElement | null)?.closest?.('[data-cue-id]') as HTMLElement | null;
      if (row) {
        const idStr = row.getAttribute('data-cue-id');
        if (idStr) {
          const id = parseInt(idStr, 10);
          if (!isNaN(id)) applyDragSelectionRef.current(id);
        }
      }
    };
    window.addEventListener('scroll', handleScrollDuringDrag, true);
    return () => window.removeEventListener('scroll', handleScrollDuringDrag, true);
    // We rely on refs for most values; rebind is unnecessary.
  }, []);

  return {
    handleDragEnter,
    handleRowPointerDown,
    handlePointerMove,
    handlePointerUp,
  };
}
