/**
 * What a form holds of something the server keeps (the Expo app's useDraft): the version it was
 * read at and what was read, and the draft. A newer version read meanwhile (an agent's write, or the
 * person's elsewhere) replaces a draft nobody touched; a draft that was changed stays, and `moved`
 * says so. An older one never does: what was just saved stays while the cache catches up.
 */
export interface Read<T> { version: number; value: T }

const copy = <T>(v: T): T => (v === undefined ? v : JSON.parse(JSON.stringify(v)) as T);

export class Draft<T> {
  /** What the draft was read from. */
  base = $state.raw<Read<T> | undefined>(undefined);
  /** The newest read seen. */
  latest = $state.raw<Read<T> | undefined>(undefined);
  draft = $state<T | undefined>(undefined);

  constructor(private readonly equal: (a: T, b: T) => boolean) {}

  get dirty(): boolean {
    return !!this.base && this.draft !== undefined && !this.equal(this.base.value, $state.snapshot(this.draft) as T);
  }

  /** Something newer than the draft's base has been read. */
  get moved(): boolean {
    return !!this.latest && !!this.base && this.latest.version > this.base.version;
  }

  /** Each read, as it comes (call it untracked, from an effect on the read). */
  read(r: Read<T> | undefined) {
    this.latest = r;
    if (r && (!this.base || (this.moved && !this.dirty))) this.adopt(r);
  }

  /** Takes `next` as what a save of `sent` made. What was typed while it was being saved stays, to be saved next. */
  wrote(next: Read<T>, sent: T) {
    const typed = this.draft !== undefined && !this.equal(sent, $state.snapshot(this.draft) as T);
    this.base = next;
    this.latest = next;
    if (!typed) this.draft = copy(next.value);
  }

  /** Takes `next` as what was read: to drop the draft for what is there now. */
  adopt(next: Read<T>) {
    this.base = next;
    this.latest = next;
    this.draft = copy(next.value);
  }
}
