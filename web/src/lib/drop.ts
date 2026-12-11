/** Getting a file in: a file button, and dropping a file anywhere on the page. */

import { $ } from "./dom";

const hasFiles = (e: DragEvent) => e.dataTransfer?.types.includes("Files") ?? false;

/** Shows `overlay` over the page while a file is dragged over it, and passes on a dropped file. */
function initDragAndDrop(overlay: HTMLElement, onFile: (file: File) => void, multiple: boolean): void {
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
    const files = [...(e.dataTransfer?.files ?? [])];
    for (const file of multiple ? files : files.slice(0, 1)) onFile(file);
  });
}

interface FileInputIds {
  choose: string;
  input: string;
  overlay: string;
  /** Pass on every file chosen or dropped, not only the first. */
  multiple?: boolean;
}

/**
 * Wires the button `choose` to the hidden file input `input`, and a drop
 * anywhere on the page (showing `overlay` while dragging) to `onFile`.
 */
export function initFileInput(ids: FileInputIds, onFile: (file: File) => void) {
  const input = $<HTMLInputElement>(ids.input);
  const multiple = ids.multiple ?? false;
  $(ids.choose).addEventListener("click", () => input.click());
  input.addEventListener("change", () => {
    const files = [...(input.files ?? [])];
    for (const file of multiple ? files : files.slice(0, 1)) onFile(file);
    input.value = "";
  });
  initDragAndDrop($(ids.overlay), onFile, multiple);
}
