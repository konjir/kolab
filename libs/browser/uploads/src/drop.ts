/**
 * Files dropped on a conversation, or pasted into its composer (docs/plans/konnect-uploads.md,
 * "The app"): both attach them to the message being written.
 *
 * `filesDrop` is an attachment (`{@attach filesDrop(…)}`) for the element files are dropped on.
 * While files are dragged over it, it carries `data-dropping`, for the app to say so.
 */
export function filesDrop(onFiles: (files: File[]) => void) {
  return (el: HTMLElement) => {
    let depth = 0;
    const files = (e: DragEvent) => !!e.dataTransfer && [...e.dataTransfer.types].includes('Files');
    const set = (on: boolean) => { if (on) el.dataset.dropping = 'true'; else delete el.dataset.dropping; };
    const enter = (e: DragEvent) => { if (!files(e)) return; e.preventDefault(); depth++; set(true); };
    const over = (e: DragEvent) => { if (!files(e)) return; e.preventDefault(); e.dataTransfer!.dropEffect = 'copy'; };
    const leave = (e: DragEvent) => { if (!files(e)) return; depth = Math.max(0, depth - 1); if (!depth) set(false); };
    const drop = (e: DragEvent) => {
      if (!files(e)) return;
      e.preventDefault();
      depth = 0;
      set(false);
      const given = [...e.dataTransfer!.files];
      if (given.length) onFiles(given);
    };
    el.addEventListener('dragenter', enter);
    el.addEventListener('dragover', over);
    el.addEventListener('dragleave', leave);
    el.addEventListener('drop', drop);
    return () => {
      el.removeEventListener('dragenter', enter);
      el.removeEventListener('dragover', over);
      el.removeEventListener('dragleave', leave);
      el.removeEventListener('drop', drop);
    };
  };
}

/**
 * The files a paste carries (a screenshot copied, files copied in a file manager), for a text
 * field's onpaste: when there are some, and `taking` (the files will be attached), the paste is
 * taken for them and its text, if any, is left out; otherwise it is left to the field.
 */
export function filesPasted(e: ClipboardEvent, taking = true): File[] {
  const items = e.clipboardData ? [...e.clipboardData.items] : [];
  const files = items.flatMap((i) => {
    if (i.kind !== 'file') return [];
    const f = i.getAsFile();
    return f ? [f] : [];
  });
  // Taken only when they will be attached: else the paste is left to the field as it was.
  if (!taking) return [];
  if (files.length) e.preventDefault();
  return files.map((f, n) => (f.name && f.name !== 'image.png' ? f : new File([f], pastedName(f.type, n), { type: f.type })));
}

/** A pasted picture's name: "Pasted image.png", then "Pasted image 2.png". */
function pastedName(type: string, n: number): string {
  const ext = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp', 'image/avif': 'avif' }[type] ?? 'bin';
  return `Pasted ${type.startsWith('image/') ? 'image' : 'file'}${n ? ` ${n + 1}` : ''}.${ext}`;
}
