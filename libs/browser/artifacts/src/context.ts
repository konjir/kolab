/**
 * What the module needs of the app it is in, given once, by the app's team layout
 * (provideArtifacts), to every piece of the module below it. Everything app-specific comes
 * through here, so a fork that changes its app's routes, names or dialogs changes only what it
 * provides, and one that drops artifacts drops the module and the few lines that place it.
 */
import { createContext, type Component } from 'svelte';
import type { ArtifactsApi } from './api.ts';

export interface Question { title: string; message: string; yes: string; destructive?: boolean }

export interface ArtifactsHost {
  /** The team shown. */
  readonly team: string;
  /** Its artifacts' calls. */
  readonly api: ArtifactsApi;
  /** Where opening one goes: the desk's panel (links.ts' panelHref), or its own page on a phone. */
  openHref(id: string, version?: number | null): string;
  /** Its own page (links.ts' artifactHref): a phone's screen, and Open in new tab. */
  pageHref(id: string, version?: number | null): string;
  /** A conversation's page, from the name the server gives it (`#general`, or a member). */
  conversationHref?(conversation: string): string | undefined;
  /** Goes to an address of the app's, keeping the scroll where it is; `replace`, in place of this one in the history. */
  go(href: string, o?: { replace?: boolean }): void;
  /** Asks before what can't be taken back; true for yes. */
  ask(q: Question): Promise<boolean>;
  /** A member as people read them (an agent as @owner/label). */
  nameOf(actor: string): string;
  /** The app's markdown, for a document's preview: without one, it shows as text. */
  readonly markdown?: Component<{ source: string }>;
}

const [get, set, has] = createContext<ArtifactsHost>();

/** Gives the module the app's ArtifactsHost, for every component below this one. */
export const provideArtifacts = (host: ArtifactsHost) => set(host);
/** The app's ArtifactsHost, from a component of the module's. */
export const artifactsHost = () => {
  if (!has()) throw new Error('@konjir/browser-artifacts: provideArtifacts(…) was not called above this component');
  return get();
};
