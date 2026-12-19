// The site's sources, served by site-sources.ts's Vite plugin.
declare module '#site-sources' {
  export const mains: Record<string, string>;
  export const footers: Record<string, string>;
  export const articles: Record<string, string>;
  export const files: Record<string, { type: string; base64: string }>;
}
declare module '#site-sources.css' {}
