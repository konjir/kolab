/**
 * A conversation's pins as its messages use them (ConversationPins): which message is pinned and by
 * whom, for the marker in its meta row; Pin and Unpin in its actions, its long-press sheet and the
 * `p` key; and the Pins panel, opened from the marker. The app's message list takes one, so it
 * knows nothing of pins but these few calls.
 */
import { useQueryClient } from '@tanstack/svelte-query';
import type { Pin } from './api.ts';
import { pinsUi } from './context.svelte.ts';
import { changed, pinsQuery } from './queries.svelte.ts';
import { livePins } from './words.ts';

export interface ConversationPins {
  /** The message's pin, while it is pinned. */
  of(message: string): Pin | undefined;
  /** Whether the person may pin here: whoever can send in it. */
  readonly can: boolean;
  /** The marker's words: `Pinned by Bo`, and its label. */
  said(p: Pin): string;
  /** Pins a message (opening the popover by `anchor`), or unpins it. */
  toggle(message: string, anchor?: HTMLElement | null): void;
  /** Opens the Pins panel. */
  open(): void;
}

/** `to`'s pins (`#general`, or a member), for its messages; `open`, how the app opens the panel. */
export function conversationPins(to: () => string, open: () => void): ConversationPins {
  const ui = pinsUi();
  const qc = useQueryClient();
  const list = pinsQuery(to);
  const live = $derived(livePins(list.data?.pins ?? [], ui.now));
  const byMessage = $derived(new Map(live.map((p) => [p.message_id, p])));
  return {
    of: (m) => byMessage.get(m),
    get can() { return !!list.data?.can_pin; },
    said: (p) => `Pinned by ${ui.host.nameOf(p.pinned_by)}${p.label ? `: ${p.label}` : ''}`,
    toggle(message, anchor) {
      const pin = byMessage.get(message);
      if (!pin) { ui.edit({ to: to(), message, anchor }); return; }
      ui.problem = undefined;
      ui.host.api.unpin(message).then(() => changed(qc, ui.host.team), (e: unknown) => { ui.problem = e instanceof Error ? e.message : String(e); });
    },
    open,
  };
}
