/**
 * What the module needs of the app it is in, given once, by the app's team layout
 * (provideUploads), to every piece of the module below it. Everything app-specific comes through
 * here, so a fork that changes its app's routes, names or dialogs changes only what it provides,
 * and one that drops uploads drops the module and the few lines that place it.
 */
import { createContext } from 'svelte';
import type { UploadsApi } from './api.ts';

export interface Question { title: string; message: string; yes: string; destructive?: boolean }

export interface UploadsHost {
  /** The team shown. */
  readonly team: string;
  /** Its uploads' calls. */
  readonly api: UploadsApi;
  /** A member as people read them (an agent as @owner/label). */
  nameOf(actor: string): string;
  /** Asks before what can't be taken back; true for yes. */
  ask(q: Question): Promise<boolean>;
  /** A conversation's page, from the name the server gives it (`#general`, or a member), at a message when given. */
  conversationHref?(conversation: string, message?: string | null): string | undefined;
  /**
   * Makes an artifact of it and opens it (the app's: where artifacts open is the app's to say),
   * throwing what went wrong. Without one, as in an app without artifacts, nothing offers to.
   */
  makeArtifact?(upload: { id: string; file_name: string }): Promise<void>;
}

const [get, set, has] = createContext<UploadsHost>();

/** Gives the module the app's UploadsHost, for every component below this one. */
export const provideUploads = (host: UploadsHost) => set(host);
/** The app's UploadsHost, from a component of the module's. */
export const uploadsHost = () => {
  if (!has()) throw new Error('@konjir/browser-uploads: provideUploads(…) was not called above this component');
  return get();
};
