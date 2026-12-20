import { describe, expect, test } from 'vitest';
import { UploadHttpError, uploadHeaders, uploadsApi, type Fetch, type Sender } from '../src/api.ts';
import { filesPasted } from '../src/drop.ts';

const ID = '01J0000000000000000000000A';

function recorder(answer: (url: string, init: RequestInit) => Response = () => Response.json({})) {
  const calls: { url: string; init: RequestInit }[] = [];
  const f: Fetch = async (input, init = {}) => {
    calls.push({ url: String(input), init });
    return answer(String(input), init);
  };
  return { calls, f };
}

describe('the uploads API client', () => {
  test('addresses: the team and the upload by their path, the file by its name, a download by download=1', () => {
    const api = uploadsApi('hub', { origin: 'https://konnect.example', fetch: recorder().f });
    expect(api.contentUrl(ID, 'a b.png')).toBe(`https://konnect.example/api/teams/hub/uploads/${ID}/a%20b.png`);
    expect(api.contentUrl(ID, 'x.pdf', true)).toBe(`https://konnect.example/api/teams/hub/uploads/${ID}/x.pdf?download=1`);
    expect(api.href(ID, 'a b.png')).toBe(`/hub/uploads/${ID}/a%20b.png`);
  });

  test('a file goes up as its bytes, octet-stream, what it is in URI-encoded konnect-* headers, with its progress', async () => {
    const sent: Parameters<Sender>[] = [];
    const sender: Sender = async (url, init) => {
      sent.push([url, init]);
      init.progress?.(5, 10);
      return Response.json({ id: ID, file_name: 'Plan · Q1.txt' }, { status: 201 });
    };
    const seen: number[] = [];
    const file = new File(['hello'], 'Plan · Q1.txt', { type: 'text/plain' });
    const out = await uploadsApi('hub', { sender }).upload(file, { to: '#general', progress: (s, t) => seen.push(s / t) });
    expect(out).toMatchObject({ id: ID });
    expect(sent[0]![0]).toBe('/api/teams/hub/uploads');
    expect(sent[0]![1].headers).toStrictEqual(uploadHeaders({ to: '#general', fileName: 'Plan · Q1.txt', contentType: 'text/plain' }));
    expect(sent[0]![1].headers['konnect-file-name']).toBe('Plan%20%C2%B7%20Q1.txt');
    expect(sent[0]![1].body).toBe(file);
    expect(seen).toStrictEqual([0.5]);
  });

  test('sending: one message, to the conversation, with the uploads, its words, the message it answers and its nonce', async () => {
    const { calls, f } = recorder(() => Response.json({ message: 'm1', uploads: [] }, { status: 201 }));
    await uploadsApi('hub', { fetch: f }).send({ to: '@bo', uploads: [ID], message: 'look', replyTo: 'm0', nonce: 'n1' });
    expect(calls[0]!.url).toBe('/api/teams/hub/uploads/send');
    expect(JSON.parse(String(calls[0]!.init.body))).toStrictEqual({ to: '@bo', uploads: [ID], message: 'look', reply_to: 'm0', nonce: 'n1' });
    await uploadsApi('hub', { fetch: f }).send({ to: '#general', uploads: [ID] });
    expect(JSON.parse(String(calls[1]!.init.body))).toStrictEqual({ to: '#general', uploads: [ID] });
  });

  test('a refusal is an UploadHttpError with its status, code and words; signed out says so', async () => {
    const { f } = recorder((url) => url.includes('?ids=')
      ? new Response('', { status: 401 })
      : Response.json({ error: 'too_large', message: 'at most 25 MB' }, { status: 413 }));
    const api = uploadsApi('hub', { fetch: f });
    const e = await api.send({ to: '#general', uploads: [ID] }).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(UploadHttpError);
    expect(e).toMatchObject({ status: 413, code: 'too_large', message: 'at most 25 MB' });
    await expect(api.many([ID])).rejects.toThrow('you are signed out: sign in again');
  });
});

describe('a paste', () => {
  test('its files are taken, a screenshot given a name; with none it is left to the field', () => {
    let prevented = 0;
    const paste = (files: File[]) => ({
      clipboardData: { items: files.map((f) => ({ kind: 'file', getAsFile: () => f })) },
      preventDefault: () => { prevented++; },
    }) as unknown as ClipboardEvent;
    const got = filesPasted(paste([new File(['x'], 'image.png', { type: 'image/png' }), new File(['y'], 'notes.txt', { type: 'text/plain' })]));
    expect(got.map((f) => f.name)).toStrictEqual(['Pasted image.png', 'notes.txt']);
    expect(prevented).toBe(1);
    expect(filesPasted(paste([]))).toStrictEqual([]);
    expect(prevented).toBe(1);
  });
});
