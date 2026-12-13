import type { WebRuling } from '@konjir/types';

/** The role that writes each layer. */
export const ROLE_OF_LAYER: Record<string, string> = { functional: 'product', technical: 'engineer' };
/** A textarea's lines, trimmed, the empty ones dropped. */
export const lines = (t: string) => t.split('\n').map((x) => x.trim()).filter(Boolean);
/** Whether a ruling was recorded on another calendar day than it was given (W6.3): an imported one, dated when it was given. */
export const recordedLater = (r: WebRuling) => !!r.recorded_at && !!r.ruled_at && r.recorded_at.slice(0, 10) !== r.ruled_at.slice(0, 10);
