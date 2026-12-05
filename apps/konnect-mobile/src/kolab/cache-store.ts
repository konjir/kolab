/**
 * Where the query cache is kept between launches: on a phone, the app's own storage (kv.ts), so the
 * last of everything shows at once and offline. In a browser, nowhere (cache-store.web.ts).
 */
export { default } from '@/kv';
