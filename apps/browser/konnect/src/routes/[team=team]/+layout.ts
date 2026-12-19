import type { LayoutLoad } from './$types';

export const load: LayoutLoad = ({ params }) => ({ team: params.team });
