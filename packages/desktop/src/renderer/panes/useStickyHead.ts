import { useLayoutEffect, useState, type RefObject } from "react";

/** Where a virtualized list starts inside a scroller that also holds a sticky head above it. */
export interface StickyHead {
  /** Height of the sticky bar, which covers the scroller's top while rows pass beneath it. */
  readonly barPx: number;
  /** Offset of the list from the top of the scroller's content: the virtualizer's `scrollMargin`. */
  readonly listOffsetPx: number;
}

const NO_HEAD: StickyHead = { barPx: 0, listOffsetPx: 0 };

/**
 * Measures a sticky bar and the list below it inside one scroller, and measures again whenever
 * either changes size, so notices appearing between them move the list's offset with them.
 */
export function useStickyHead(
  scrollRef: RefObject<HTMLElement | null>,
  barRef: RefObject<HTMLElement | null>,
  listRef: RefObject<HTMLElement | null>,
  listShown: boolean,
): StickyHead {
  const [head, setHead] = useState(NO_HEAD);
  useLayoutEffect(() => {
    const scroller = scrollRef.current;
    const bar = barRef.current;
    if (scroller === null || bar === null) return;
    const measure = (): void => {
      const list = listRef.current;
      const barPx = bar.offsetHeight;
      const listOffsetPx =
        list === null
          ? 0
          : list.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop;
      setHead((current) =>
        current.barPx === barPx && current.listOffsetPx === listOffsetPx ? current : { barPx, listOffsetPx },
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    for (const child of scroller.children) observer.observe(child);
    return () => observer.disconnect();
  }, [scrollRef, barRef, listRef, listShown]);
  return head;
}
