/**
 * In a browser the query cache is kept in memory alone (docs/plans/konnect-web.md): a reload reads
 * from Kolab again, and no message stays in the browser once the tab closes. The phone's is
 * cache-store.ts.
 */
const nowhere = {
  async getItem(_key: string): Promise<string | null> { return null; },
  async setItem(_key: string, _value: string): Promise<void> { /* kept nowhere */ },
  async removeItem(_key: string): Promise<void> { /* nothing was kept */ },
};

export default nowhere;
