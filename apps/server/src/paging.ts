import * as z from 'zod/v4';
import { PAGE_DEFAULT, PAGE_MAX } from '@konjir/types';

/** Every list verb's paging parameters (W2.21, D71): where to start, and how many. */
export const paging = {
  cursor: z.string().optional().describe('The next a previous call returned, to read the page after it, with the same other parameters. Omit it for the first page.'),
  limit: z.number().int().optional().describe(`How many to return: ${PAGE_DEFAULT} by default, at most ${PAGE_MAX}.`),
};

/** What a list verb's description says of its paging. */
export const PAGED = ` Paged: returns at most limit items (${PAGE_DEFAULT} by default, at most ${PAGE_MAX}) and next. While next isn't null there are more: call again with cursor=next to read them.`;

/** A conversation's list's parameter to open it at a message (pageBothWays), as a search result does. */
export const around = {
  around: z.string().optional().describe('The id of a message of this conversation: the page is centred on it, half older and half newer, with next for the older ones and newer for the newer ones. Not with cursor.'),
};

/** What a conversation's list's description says of around. */
export const AROUND = ' With around=<message id>, the page is centred on that message, as when opening a search result: it, up to half of limit older and the rest newer, and newer beside next: call with cursor=newer for the newer ones, which returns newer again, null when there are none.';
