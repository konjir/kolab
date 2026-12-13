import { goto } from '$app/navigation';

/** Whether konnect has moved from one of its pages to another in this tab, so Back stays in it. */
let moved = false;
/** Told of each navigation (the root layout's afterNavigate): one from a page of konnect's. */
export const navigated = (from: URL | null | undefined) => { if (from) moved = true; };

/** Back to the screen before, when konnect opened this one; else (opened by its address) to `fallback`. */
export function goBack(fallback: string) {
  if (moved) history.back();
  else void goto(fallback, { replace: true });
}
