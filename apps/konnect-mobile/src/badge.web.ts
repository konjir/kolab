/**
 * How many are unread, in a browser: the tab's title, `(3) konnect`, which shows while the tab is
 * behind others. The router names the document after each screen it shows, so the title is put
 * back whenever anything else changes it.
 */
let count = 0;
let watching = false;

const title = () => (count > 0 ? `(${count > 99 ? '99+' : count}) konnect` : 'konnect');
const apply = () => { if (document.title !== title()) document.title = title(); };

export const setBadge = async (n: number): Promise<boolean> => {
  count = Math.max(0, Math.floor(n));
  apply();
  if (!watching) {
    watching = true;
    new MutationObserver(apply).observe(document.head, { childList: true, subtree: true, characterData: true });
  }
  return true;
};
