/**
 * The calls konnect's app makes about pins (docs/plans/konnect-pins.md): konnect's tools over
 * /mcp, as the app's other reads are, through the `call` the app gives (its session's). Plain
 * TypeScript, with no framework, so a test (or another app) can use it as it is.
 */

/** A pinned message, as konnect reads it (libs/pins' PinnedMessage). */
export interface PinnedMessage {
  id: string; from: string; message: string; reply_to: string | null; sent_at: string;
  channel?: string; mentions?: string[]; to?: string;
  from_deleted?: true; to_deleted?: true;
}

/** A pin, as the server shows it to the person asking (libs/pins' PinView, as JSON). */
export interface Pin {
  id: string; team: string;
  /** Its conversation, as the person names it: `#general`, `@bo`. */
  conversation: string;
  message_id: string;
  message: PinnedMessage;
  label: string | null;
  pinned_by: string; pinned_at: string;
  changed_by: string | null; changed_at: string | null;
  /** When it ends; null: when someone unpins it. */
  until: string | null;
}

/** A conversation's pins, newest first (libs/pins' PinList). */
export interface PinList {
  team: string; conversation: string; to: string | null;
  /** Whether the person may pin, change and unpin here: whoever can send in it. */
  can_pin: boolean;
  version: string; max: number;
  pins: Pin[];
}

/** One of konnect's tools, called as the person: its structured answer, or a refusal thrown with konnect's words. */
export type Call = <T>(tool: string, args: Record<string, unknown>) => Promise<T>;

/** What a pin's label and end date change to: a label of null (or '') clears it, an end date of null too; left out, it stays. */
export interface PinWords { label?: string | null; until?: string | null }

export function pinsApi(call: Call) {
  const words = (o: PinWords) => ({ ...(o.label !== undefined ? { label: o.label } : {}), ...(o.until !== undefined ? { until: o.until } : {}) });
  return {
    /** A conversation's pins: `#name`, or a member for the person's direct conversation with them. */
    list: (to: string) => call<PinList>('konjir_list_pins', { to }),
    /** Pins a message in its own conversation (`to`, so a message of another is refused). */
    pin: (message: string, o: PinWords & { to?: string } = {}) => call<Pin>('konjir_pin_message', { message, ...(o.to ? { to: o.to } : {}), ...words(o) }),
    /** Changes a pin's label or end date. */
    change: (message: string, o: PinWords) => call<Pin>('konjir_change_pin', { message, ...words(o) }),
    /** Unpins a message, whoever pinned it. */
    unpin: (message: string) => call<{ unpinned: string; conversation: string }>('konjir_unpin_message', { message }),
  };
}
export type PinsApi = ReturnType<typeof pinsApi>;
