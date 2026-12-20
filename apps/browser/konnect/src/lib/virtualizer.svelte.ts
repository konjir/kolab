/**
 * TanStack Virtual's core for Svelte 5's runes. `@tanstack/svelte-virtual` (3.13.60, the latest)
 * is still built on Svelte 4's stores (it returns a Readable, peer svelte ^3 || ^4 || ^5), so this
 * does for runes what its React adapter does for hooks: the options are set before each render
 * (`$effect.pre`, where an end-anchored virtualizer notes the row on screen before rows are added
 * above it), `_willUpdate` runs after each render (`$effect`, where it puts that row back where it
 * was, now the DOM has the new height), and every change the virtualizer reports re-renders.
 */
import { Virtualizer, elementScroll, observeElementOffset, observeElementRect, type PartialKeys, type VirtualizerOptions } from '@tanstack/virtual-core';

export type ListOptions = PartialKeys<VirtualizerOptions<HTMLElement, HTMLElement>, 'observeElementRect' | 'observeElementOffset' | 'scrollToFn'>;

export function createVirtualizer(options: () => ListOptions) {
  let version = $state(0);
  const opts = $derived(options());
  const resolve = (o: ListOptions): VirtualizerOptions<HTMLElement, HTMLElement> => ({
    observeElementRect, observeElementOffset, scrollToFn: elementScroll, ...o,
    onChange: (v, sync) => { version++; o.onChange?.(v, sync); },
  });
  const v = new Virtualizer<HTMLElement, HTMLElement>(resolve(opts));

  $effect.pre(() => { v.setOptions(resolve(opts)); });
  $effect(() => v._didMount());
  $effect(() => {
    void opts;
    void version;
    v._willUpdate();
  });

  return {
    instance: v,
    /** The rows to render now. */
    get items() { void version; void opts; return v.getVirtualItems(); },
    get totalSize() { void version; void opts; return v.getTotalSize(); },
    /** Whether the list is scrolled to its end (within the threshold). */
    get atEnd() { void version; void opts; return v.isAtEnd(); },
    /** An attachment for each row: measured as it mounts and whenever it resizes. */
    measure: (node: HTMLElement) => {
      v.measureElement(node);
      return () => v.measureElement(null);
    },
  };
}
