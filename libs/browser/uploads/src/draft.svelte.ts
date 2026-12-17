/**
 * The files attached to the message being written (docs/plans/konnect-uploads.md, "The app"): each
 * uploaded as soon as it is chosen, dropped or pasted, so writing isn't held up by a big file, and
 * shown in the composer's tray with its progress. Sending the message sends them with it
 * (the app calls `api.send` with `ids`); removing one deletes it from the server, where it was
 * pending and seen by no one else.
 */
import { MAX_MESSAGE_TEXT } from '@konjir/types';
import { uploadLinesBudget, wordsRoom } from '@konjir/uploads/links';
import { UploadHttpError, type Upload, type UploadsApi } from './api.ts';

export type DraftState = 'uploading' | 'ready' | 'failed';

export interface DraftItem {
  /** This page's own key for it. */
  key: string;
  file: File;
  name: string;
  bytes: number;
  type: string;
  /** How much has gone up, from 0 to 1. */
  progress: number;
  state: DraftState;
  /** The upload, once the server has it. */
  upload?: Upload;
  /** Why it failed. */
  error?: string;
  /** A picture of it, for an image: an object URL, let go when it leaves the tray. */
  preview?: string;
}

/** The most files a message carries (uploads.per_message's default); the server says if its admin set fewer. */
export const PER_MESSAGE = 10;

const PICTURES = /^image\/(png|jpeg|gif|webp|avif)$/;

export class UploadDraft {
  items = $state<DraftItem[]>([]);
  private aborts = new Map<string, AbortController>();
  private n = 0;

  /**
   * `api` and `to` are read as each file goes up: the team's calls, and the conversation it is
   * for (`#channel`, or a member). `max`: the most files one message carries.
   */
  constructor(private readonly o: { api: () => UploadsApi; to: () => string; max?: number }) {}

  /** Each upload's id, in the tray's order, once all are up. */
  get ids(): string[] { return this.items.flatMap((i) => (i.upload ? [i.upload.id] : [])); }
  /** Something is attached, and every file is up: the message can go. */
  get ready() { return this.items.length > 0 && this.items.every((i) => i.state === 'ready'); }
  /** A file is still going up. */
  get busy() { return this.items.some((i) => i.state === 'uploading'); }
  /** A file couldn't go up: remove it, or try again. */
  get failed() { return this.items.some((i) => i.state === 'failed'); }

  /**
   * The most characters the message's words may have beside these files' lines: exact for the
   * files up, and for one still going up the most its lines could take (uploadLinesBudget, with
   * `origin`, where links lead), so the composer never lets through words that won't fit.
   */
  room(origin: string): number {
    const up = this.items.flatMap((i) => (i.upload ? [i.upload] : []));
    const going = this.items.filter((i) => i.state === 'uploading').length;
    if (!up.length && !going) return MAX_MESSAGE_TEXT;
    return (up.length ? wordsRoom(up) : MAX_MESSAGE_TEXT - 2) - going * (uploadLinesBudget(origin) + 1);
  }

  /**
   * The files up, taken out of the tray to go with a message: they stay on the server, now the
   * message's. Any that couldn't go up stay in the tray, with their error, to try again or remove.
   */
  take(): Upload[] {
    const taken = this.items.filter((i) => i.state === 'ready' && i.upload);
    for (const it of taken) this.let(it);
    this.items = this.items.filter((i) => !taken.includes(i));
    return taken.map((i) => i.upload!);
  }

  /** Attaches files, each uploaded at once. Gives back why some weren't, past the most a message carries. */
  add(files: Iterable<File>): string | undefined {
    const max = this.o.max ?? PER_MESSAGE;
    const given = [...files];
    const room = Math.max(0, max - this.items.length);
    for (const file of given.slice(0, room)) {
      const key = `u${++this.n}`;
      this.items.push({
        key, file, name: file.name || 'file', bytes: file.size, type: file.type, progress: 0, state: 'uploading',
        preview: PICTURES.test(file.type) && typeof URL.createObjectURL === 'function' ? URL.createObjectURL(file) : undefined,
      });
      void this.start(key);
    }
    return given.length > room ? `A message carries at most ${max} files: ${given.length - room === 1 ? 'one was' : `${given.length - room} were`} left out.` : undefined;
  }

  private item(key: string) { return this.items.find((i) => i.key === key); }

  private async start(key: string) {
    const it = this.item(key);
    if (!it) return;
    const abort = new AbortController();
    this.aborts.set(key, abort);
    it.state = 'uploading';
    it.progress = 0;
    it.error = undefined;
    try {
      const upload = await this.o.api().upload(it.file, {
        to: this.o.to(), name: it.name, signal: abort.signal,
        progress: (sent, total) => { const now = this.item(key); if (now) now.progress = total ? Math.min(1, sent / total) : 0; },
      });
      const now = this.item(key);
      // Removed while it went up: it goes from the server too.
      if (!now) { void this.o.api().remove(upload.id).catch(() => undefined); return; }
      now.upload = upload;
      now.progress = 1;
      now.state = 'ready';
    } catch (e) {
      const now = this.item(key);
      if (!now || (e instanceof DOMException && e.name === 'AbortError')) return;
      now.state = 'failed';
      now.error = e instanceof UploadHttpError && e.code === 'rate_limited' ? 'Too many uploads; try again in a moment' : (e as Error).message;
    } finally {
      this.aborts.delete(key);
    }
  }

  /** Tries a failed file again. */
  retry(key: string) {
    const it = this.item(key);
    if (it?.state === 'failed') void this.start(key);
  }

  /** Takes a file out of the tray: stopped if it is going up, deleted from the server if it is up. */
  remove(key: string) {
    const it = this.item(key);
    if (!it) return;
    this.aborts.get(key)?.abort();
    if (it.upload) void this.o.api().remove(it.upload.id).catch(() => undefined);
    this.let(it);
    this.items = this.items.filter((i) => i.key !== key);
  }

  /**
   * Empties the tray, another conversation opened or the page left: what went up is deleted from
   * the server. (Files that go with a message leave it by take.)
   */
  clear() {
    for (const it of this.items) {
      this.aborts.get(it.key)?.abort();
      if (it.upload) void this.o.api().remove(it.upload.id).catch(() => undefined);
      this.let(it);
    }
    this.items = [];
  }

  private let(it: DraftItem) {
    if (it.preview && typeof URL.revokeObjectURL === 'function') URL.revokeObjectURL(it.preview);
  }
}
