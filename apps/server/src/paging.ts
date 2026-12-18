import * as z from 'zod/v4';
import { PAGE_DEFAULT, PAGE_MAX } from '@konjir/types';

/** Every list verb's paging parameters (W2.21, D71): where to start, and how many. */
export const paging = {
  cursor: z.string().optional().describe('A previous call\'s next, for the page after it'),
  limit: z.number().int().optional().describe(`How many to return: ${PAGE_DEFAULT} by default, at most ${PAGE_MAX}.`),
};

/** What a list verb's description says of its paging. */
export const PAGED = ` Paged: at most limit items (${PAGE_DEFAULT} by default, ${PAGE_MAX} at most); while next isn't null, call again with cursor=next.`;

/**
 * A conversation's list's parameters to open it at a message (pageBothWays), as a search result
 * does, and to read what is newer than one, as an open screen does.
 */
export const around = {
  around: z.string().optional().describe('A message\'s id: the page is centred on it. Not with cursor'),
  after: z.string().optional().describe('A message\'s id: only the messages newer than it. Not with cursor or around'),
};

/** What a conversation's list's description says of around and after. */
export const AROUND = ' around=<message id> centres the page on that message, with newer beside next: cursor=newer reads the newer ones. after=<message id> reads only those newer than it.';
