import { redirect } from '@sveltejs/kit';
import { teamHome } from '#lib/routes.ts';
import type { PageLoad } from './$types';

/** You was a tab: its theme and Sign out are in the team menu now (docs/plans/konnect-control-board.md, step 8). An address someone kept opens Home. */
export const load: PageLoad = ({ params }) => redirect(307, teamHome(params.team));
