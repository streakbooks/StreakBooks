/** Returns the largest leading set of menu widths that fits, reserving More when needed. */
export function visiblePrimaryMenuCount(
  menuWidths: readonly number[],
  availableWidth: number,
  overflowWidth = 68,
  gap = 2,
): number {
  if (menuWidths.length === 0 || !Number.isFinite(availableWidth) || availableWidth <= 0) return 0;
  for (let count = menuWidths.length; count >= 0; count -= 1) {
    const menuWidth = menuWidths
      .slice(0, count)
      .reduce((total, width) => total + Math.max(0, width), 0);
    const gaps = Math.max(0, count - 1) * gap;
    const moreWidth = count < menuWidths.length ? overflowWidth + (count > 0 ? gap : 0) : 0;
    if (menuWidth + gaps + moreWidth <= availableWidth) return count;
  }
  return 0;
}
