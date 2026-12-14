/**
 * The project menu: save the project as one file (.lacquer) to keep or move
 * to another computer, open such a file, or start a new project.
 */

import { $ } from "../../lib/dom";
import { saveBlob } from "../../lib/save";
import { newProject } from "../../studio/model";
import { EXTENSION, projectFromFile, projectToFile } from "../../studio/project-file";
import { saveNow, studio } from "../../studio/state";
import { replaceProject } from "./open";
import { status } from "./status";

const dialog = () => $<HTMLDialogElement>("project-dialog");
const message = (err: unknown, fallback: string) => (err instanceof Error && err.message ? err.message : fallback);

export async function saveProjectFile(): Promise<void> {
  const p = studio.project;
  dialog().close();
  status(`Saving “${p.name}${EXTENSION}”…`);
  try {
    await saveNow();
    const blob = await projectToFile(p);
    saveBlob(blob, `${p.name}${EXTENSION}`);
    const mb = (blob.size / 1e6).toFixed(1);
    status(
      `Saved “${p.name}${EXTENSION}” (${mb} MB), with its audio. Open it here or on another computer to carry on.`,
    );
  } catch (err) {
    status(message(err, "Couldn't save the project file."));
  }
}

/** Asks before the open project is replaced, unless it is empty. */
function mayReplace(): boolean {
  const p = studio.project;
  if (p.tracks.length === 0) return true;
  return confirm(
    `Replace “${p.name}”? It will be removed from this browser. To keep it, save it as a project file first.`,
  );
}

async function startNew(): Promise<void> {
  dialog().close();
  if (!mayReplace()) return;
  try {
    await replaceProject(newProject());
    status("Started a new project.");
  } catch (err) {
    status(message(err, "Couldn't start a new project."));
  }
}

async function openFile(file: File): Promise<void> {
  dialog().close();
  try {
    const { project, files } = await projectFromFile(file);
    if (!mayReplace()) return;
    await replaceProject(project, files);
  } catch (err) {
    status(message(err, `Couldn't open “${file.name}”.`));
  }
}

export function initProjectMenu(): void {
  const input = $<HTMLInputElement>("project-file");
  $("project-menu").addEventListener("click", () => dialog().showModal());
  $("project-save").addEventListener("click", () => void saveProjectFile());
  $("project-open").addEventListener("click", () => input.click());
  $("open-project-empty").addEventListener("click", () => input.click());
  $("project-new").addEventListener("click", () => void startNew());
  $("project-close").addEventListener("click", () => dialog().close());
  input.addEventListener("change", () => {
    const file = input.files?.[0];
    input.value = "";
    if (file) void openFile(file);
  });
}
