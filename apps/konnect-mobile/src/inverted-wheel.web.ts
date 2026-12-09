/**
 * Turns the wheel the right way round over an inverted list. FlashList inverts by flipping the
 * list upside down (scaleY(-1)), and each row back; a browser scrolls the flipped element as if
 * it weren't, so a wheel or trackpad moved it the opposite way. This takes the wheel's vertical
 * movement itself and scrolls by its opposite. `mounted` is whatever remounts the list (its key).
 */
import { useEffect, type RefObject } from 'react';

const LINE = 16;

export function useInvertedWheel(list: RefObject<{ getScrollableNode(): unknown } | null>, mounted?: unknown): void {
  useEffect(() => {
    const node = list.current?.getScrollableNode() as HTMLElement | null | undefined;
    if (!node?.addEventListener) return;
    const onWheel = (e: WheelEvent) => {
      // Not a pinch (ctrl), and not a sideways movement, which is a code block's own to scroll.
      if (e.ctrlKey || e.deltaY === 0 || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
      const unit = e.deltaMode === 1 ? LINE : e.deltaMode === 2 ? node.clientHeight : 1;
      node.scrollTop -= e.deltaY * unit;
      e.preventDefault();
    };
    // Not passive: it must stop the browser's own scroll.
    node.addEventListener('wheel', onWheel, { passive: false });
    return () => node.removeEventListener('wheel', onWheel);
  }, [list, mounted]);
}
