import { describe, expect, test } from 'vitest';
import { MAX_MESSAGE_TEXT } from '@konjir/types';
import { uploadLinesBudget, wordsRoom } from '@konjir/uploads/links';
import { UploadHttpError, type UploadsApi } from '../src/api.ts';
import { UploadDraft } from '../src/draft.svelte.ts';

/** An API whose uploads wait until `finish` is called, recording what is removed. */
function api() {
  const waiting: { name: string; ok: () => void; no: (e: Error) => void }[] = [];
  const removed: string[] = [];
  let n = 0;
  const fake = {
    upload: (file: File, u: { name?: string; progress?: (s: number, t: number) => void; signal?: AbortSignal }) => new Promise((ok, no) => {
      u.progress?.(1, 2);
      const id = `U${++n}`;
      waiting.push({ name: u.name ?? file.name, ok: () => ok({ id, file_name: file.name, bytes: file.size, link: `https://k.example/hub/uploads/${id}/${file.name}` }), no });
      u.signal?.addEventListener('abort', () => no(new DOMException('stopped', 'AbortError')));
    }),
    remove: async (id: string) => { removed.push(id); return { deleted: id, file_name: '' }; },
  } as unknown as UploadsApi;
  return { fake, waiting, removed };
}
const tick = () => new Promise((r) => setTimeout(r, 0));
const file = (name: string) => new File(['x'], name, { type: 'text/plain' });

describe('the files attached to a message being written', () => {
  test('each goes up at once, with its progress; ready once all are; ids in order', async () => {
    const { fake, waiting } = api();
    const d = new UploadDraft({ api: () => fake, to: () => '#general' });
    d.add([file('a.txt'), file('b.txt')]);
    expect(d.items.map((i) => [i.name, i.state, i.progress])).toStrictEqual([['a.txt', 'uploading', 0.5], ['b.txt', 'uploading', 0.5]]);
    expect(d.busy).toBe(true);
    waiting[1]!.ok();
    await tick();
    expect(d.ready).toBe(false);
    waiting[0]!.ok();
    await tick();
    expect(d.ready).toBe(true);
    expect(d.ids).toStrictEqual(['U1', 'U2']);
  });

  test('at most so many a message: the rest are left out, and it says so', () => {
    const { fake } = api();
    const d = new UploadDraft({ api: () => fake, to: () => '#general', max: 2 });
    expect(d.add([file('a'), file('b'), file('c')])).toBe('A message carries at most 2 files: one was left out.');
    expect(d.items).toHaveLength(2);
  });

  test('a failure can be tried again; one removed is stopped, or deleted from the server once up; those taken to send stay there', async () => {
    const { fake, waiting, removed } = api();
    const d = new UploadDraft({ api: () => fake, to: () => '#general' });
    d.add([file('a'), file('b'), file('c')]);
    waiting[0]!.no(new Error('at most 25 MB'));
    await tick();
    expect(d.items[0]).toMatchObject({ state: 'failed', error: 'at most 25 MB' });
    expect(d.failed).toBe(true);
    d.retry(d.items[0]!.key);
    expect(d.items[0]!.state).toBe('uploading');
    d.remove(d.items[1]!.key);
    waiting[2]!.ok();
    await tick();
    d.remove(d.items[1]!.key);
    expect(removed).toStrictEqual(['U3']);
    waiting[3]!.ok();
    await tick();
    expect(d.take().map((u) => u.id)).toStrictEqual(['U4']);
    expect(d.items).toStrictEqual([]);
    expect(removed).toStrictEqual(['U3']);
  });

  test('sending takes only the files up: one that failed stays in the tray, with its error, to try again or remove', async () => {
    const { fake, waiting, removed } = api();
    const d = new UploadDraft({ api: () => fake, to: () => '#general' });
    d.add([file('a'), file('b')]);
    waiting[0]!.ok();
    waiting[1]!.no(new UploadHttpError(429, 'rate_limited', 'at most 60 uploads a minute'));
    await tick();
    expect(d.take().map((u) => u.file_name)).toStrictEqual(['a']);
    expect(d.items.map((i) => [i.name, i.state, i.error])).toStrictEqual([['b', 'failed', 'Too many uploads; try again in a moment']]);
    d.retry(d.items[0]!.key);
    waiting[2]!.ok();
    await tick();
    expect(d.items[0]!.state).toBe('ready');
    d.remove(d.items[0]!.key);
    expect(removed).toStrictEqual(['U3']);
  });

  test("the words' room leaves the files' lines, and the most a file still going up could take", async () => {
    const { fake, waiting } = api();
    const d = new UploadDraft({ api: () => fake, to: () => '#general' });
    expect(d.room('https://k.example')).toBe(MAX_MESSAGE_TEXT);
    d.add([file('a')]);
    expect(d.room('https://k.example')).toBe(MAX_MESSAGE_TEXT - 2 - uploadLinesBudget('https://k.example') - 1);
    waiting[0]!.ok();
    await tick();
    const up = d.items[0]!.upload!;
    expect(d.room('https://k.example')).toBe(wordsRoom([up]));
  });

  test('cleared without sending, what went up is deleted', async () => {
    const { fake, waiting, removed } = api();
    const d = new UploadDraft({ api: () => fake, to: () => '#general' });
    d.add([file('a')]);
    waiting[0]!.ok();
    await tick();
    d.clear();
    expect(removed).toStrictEqual(['U1']);
  });
});
