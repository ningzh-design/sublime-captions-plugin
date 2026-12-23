// Selection updates shared by the toolbar, rows and drag selection.

export const selectAll = (selected: ReadonlySet<number>, ids: Iterable<number>): Set<number> => {
  const next = new Set(selected);
  for (const id of ids) next.add(id);
  return next;
};

export const invertSelection = (selected: ReadonlySet<number>, ids: Iterable<number>): Set<number> => {
  const next = new Set(selected);
  for (const id of ids) {
    if (next.has(id)) next.delete(id);
    else next.add(id);
  }
  return next;
};

export const toggleSelection = (selected: ReadonlySet<number>, id: number): Set<number> => {
  const next = new Set(selected);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  return next;
};
