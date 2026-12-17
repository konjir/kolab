/**
 * How the person sees Activity (docs/plans/konnect-activity-grid.md): the grid, or the list of
 * mentions (`/<team>/mentions`), as they last chose, remembered per person on this device.
 */
export type ActivityView = 'grid' | 'list';

const key = (actor: string) => `konnect.activity-view.${actor}`;

export function chosenView(actor: string | undefined): ActivityView {
  if (!actor) return 'grid';
  try { return localStorage.getItem(key(actor)) === 'list' ? 'list' : 'grid'; } catch { return 'grid'; }
}

export function chooseView(actor: string | undefined, view: ActivityView) {
  if (!actor) return;
  try { localStorage.setItem(key(actor), view); } catch { /* not remembered */ }
}
