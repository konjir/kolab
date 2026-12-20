import { NOT_FOUND_SHELL, siteDescription } from '#lib/content.ts';
import type { PageLoad } from './$types';

// Written as 404.html itself, not 404.html/index.html.
export const trailingSlash = 'never';

export const load: PageLoad = () => ({ shell: NOT_FOUND_SHELL, description: siteDescription() });
