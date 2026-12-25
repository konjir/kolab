/**
 * Going to a message whose conversation is open at it already: the address (its `message`) doesn't
 * change, so the list, perhaps scrolled away since, wouldn't move. What takes the person to a
 * message (a reply's Open, a pin) says so as it goes, with the message's own address
 * (conversationHref), and the conversation on screen, if it is the one, goes back to it once there.
 */
const heard = new Set<(href: string) => void>();

/** Says the person is going to the message at `href`, just before they do. */
export const goingTo = (href: string) => { for (const fn of heard) fn(href); };

/** Hears each goingTo; returns what stops it. */
export function whenGoingTo(fn: (href: string) => void): () => void {
  heard.add(fn);
  return () => { heard.delete(fn); };
}
