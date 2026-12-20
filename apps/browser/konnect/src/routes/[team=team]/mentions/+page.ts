import { redirect } from '@sveltejs/kit';
import { teamHref } from '#lib/routes.ts';
import type { PageLoad } from './$types';

/** Mentions was Activity's list; Activity lists all it did (docs/plans/konnect-streamline.md, 2.1). An address someone kept opens Activity. */
export const load: PageLoad = ({ params }) => redirect(307, teamHref(params.team, 'activity'));
