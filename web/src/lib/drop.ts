/** Getting a file in: a file button, and dropping a file anywhere on the page. */

import { $ } from "./dom";

const hasFiles = (e: DragEvent) => e.dataTransfer?.types.includes("Files") ?? false;

/** Shows `overlay` over the page while a file is dragged over it, and passes on a dropped file. */
function initDragAndDrop(overlay: HTMLElement, onFile: (file: File) => void): void {
  let depth = 0;
  const setDragging = (on: boolean) => {
    overlay.hidden = !on;
    document.body.classList.toggle("dragging", on);
  };
  document.addEventListener("dragenter", (e) => {
    if (!hasFiles(e)) return;
    depth++;
    setDragging(true);
  });
  document.addEventListener("dragleave", () => {
    if (--depth > 0) return;
    depth = 0;
    setDragging(false);
  });
  document.addEventListener("dragover", (e) => hasFiles(e) && e.preventDefault());
  document.addEventListener("drop", (e) => {
    e.preventDefault();
    depth = 0;
    setDragging(false);
    const file = e.dataTransfer?.files[0];
    if (file) onFile(file);
  });
}

/**
 * Wires the button `chooseId` to the hidden file input `inputId`, and a drop
 * anywhere on the page (showing `overlayId` while dragging) to `onFile`.
 */
export function initFileInput(ids: { choose: string; input: string; overlay: string }, onFile: (file: File) => void) {
  const input = $<HTMLInputElement>(ids.input);
  $(ids.choose).addEventListener("click", () => input.click());
  input.addEventListener("change", () => {
    if (input.files?.[0]) onFile(input.files[0]);
    input.value = "";
  });
  initDragAndDrop($(ids.overlay), onFile);
}
