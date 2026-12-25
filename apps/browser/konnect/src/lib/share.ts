/**
 * Sharing a link (a message's own address, MessageList's Share). Where the system's share sheet is
 * asked for (`sheet`: a touch screen, where it is how a link is handed to another app) and the
 * browser has one, the link goes to it; anywhere else, and where the sheet couldn't be opened, the
 * link is copied, to paste where it is wanted. Only the link is shared, never the message's words:
 * whoever opens it reads the message in konnect, if it is theirs to read.
 */

/** How a link was shared: handed to the system's sheet, copied, given up by the person, or neither could be done. */
export type Shared = 'shared' | 'copied' | 'cancelled' | 'failed';

type Sharing = Partial<Pick<Navigator, 'share' | 'clipboard'>>;

/** Whether this browser has the system's share sheet. */
export const hasShareSheet = (nav: Sharing | undefined = globalThis.navigator) => typeof nav?.share === 'function';

export async function shareLink(url: string, o: { sheet?: boolean } = {}, nav: Sharing | undefined = globalThis.navigator): Promise<Shared> {
  if (o.sheet && nav && hasShareSheet(nav)) {
    try {
      await nav.share!({ url });
      return 'shared';
    } catch (e) {
      // The person closed the sheet: nothing more to do. Anything else (the browser wouldn't open it), and the link is copied.
      if ((e as { name?: string } | null)?.name === 'AbortError') return 'cancelled';
    }
  }
  try {
    await nav!.clipboard!.writeText(url);
    return 'copied';
  } catch {
    return 'failed';
  }
}
