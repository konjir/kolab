import { redirect } from '@sveltejs/kit';
import { teamHome } from '#lib/routes.ts';
import type { PageLoad } from './$types';

/** DMs was a tab: Home's Chats lists the same people and agents (docs/plans/konnect-control-board.md, step 8). An address someone kept opens Home. */
export const load: PageLoad = ({ params }) => redirect(307, teamHome(params.team));
