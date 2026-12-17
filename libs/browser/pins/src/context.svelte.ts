/**
 * What the module needs of the app it is in, given once, by the app's team layout (providePins), to
 * every piece of the module below it. Everything app-specific comes through here, so a fork that
 * changes its app's routes, names or dialogs changes only what it provides, and one that drops pins
 * drops the module and the few lines that place it.
 *
 * With it, the module keeps what its pieces share: the pin being written (PinEditor, opened from a
 * message, the strip or the panel), a refusal to show, and the minute, so a pin whose end date has
 * passed leaves the strip without waiting for the sweep.
 */
import { createContext, type Component } from 'svelte';
import type { References } from '@konjir/browser-items';
import type { Pin, PinsApi } from './api.ts';

/** A member as the module draws them: an agent's picture is its owner's. */
export interface PinMember { kind: string; owner?: string | null }

export interface PinsHost {
  /** The team shown. */
  readonly team: string;
  /** Its pins' calls. */
  readonly api: PinsApi;
  /** Whether the window is a desk's: the panel opens beside the conversation, else as a sheet over it. */
  readonly desk: boolean;
  /** A member as people read them (an agent as @owner/label). */
  nameOf(actor: string): string;
  /** A member, when the team has them: an agent's picture and its markdown. */
  memberOf(actor: string): PinMember | undefined;
  /** A member's page, for their name and picture. */
  memberHref?(actor: string, kind: string): string;
  /** A conversation's page (`#general`, or a member), at a message when given. */
  conversationHref(to: string, message?: string): string | undefined;
  /** Goes to an address of the app's, keeping the scroll where it is; `replace`, in place of this one in the history. */
  go(href: string, o?: { replace?: boolean }): void;
  /** The app's markdown, for an agent's message: without one, it shows as text. */
  readonly markdown?: Component<{ source: string; refs?: References }>;
}

/** The pin being written: a message to pin, or a pin to change (its label, or its end date first). */
export interface Editing {
  to: string;
  message: string;
  /** Pinned already: what is changed. */
  pin?: Pin;
  focus?: 'label' | 'until';
  /** What opened it, to place the popover by on a desk and to give the focus back to. */
  anchor?: HTMLElement | null;
}

/** What the module's pieces share, below the app's host. */
export class PinsUi {
  editing = $state<Editing>();
  /** A refusal to show, with konnect's words. */
  problem = $state<string>();
  /** The minute, for end dates. */
  now = $state(Date.now());
  constructor(readonly host: PinsHost) {}
  edit(e: Editing) { this.problem = undefined; this.editing = e; }
}

const [get, set, has] = createContext<PinsUi>();

/** Gives the module the app's PinsHost, for every component below this one. */
export function providePins(host: PinsHost): PinsUi {
  const ui = new PinsUi(host);
  $effect(() => {
    const t = setInterval(() => { ui.now = Date.now(); }, 30_000);
    return () => clearInterval(t);
  });
  return set(ui);
}
/** The module's shared state, with the app's host, from a component of the module's. */
export const pinsUi = () => {
  if (!has()) throw new Error('@konjir/browser-pins: providePins(…) was not called above this component');
  return get();
};
export const pinsHost = () => pinsUi().host;
