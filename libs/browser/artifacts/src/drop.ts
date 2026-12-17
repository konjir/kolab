/**
 * Dropping files on a conversation (docs/plans/konnect-artifacts.md, "Drag and drop"): an
 * attachment (`{@attach fileDrop(…)}`) for the element files are dropped on. While files are
 * dragged over it, it carries `data-dropping`, for the app to say so; a drop gives the first file.
 */
export function fileDrop(onFile: (file: File) => void) {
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
      const f = e.dataTransfer!.files[0];
      if (f) onFile(f);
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
