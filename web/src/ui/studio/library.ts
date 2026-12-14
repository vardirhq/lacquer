/** Browse saved arrangements. Only the open project's audio needs to be decoded. */
import { ask } from "../../lib/ask";
import { $ } from "../../lib/dom";
import { newId, type Project } from "../../studio/model";
import { changed, studio } from "../../studio/state";
import { listProjects, removeProject } from "../../studio/store";
import { replaceProject } from "./open";
import { status } from "./status";

const dialog = () => $<HTMLDialogElement>("project-dialog");
const input = (id: string) => $<HTMLInputElement>(id);
const notice = (text: string) => {
  $("library-status").textContent = text;
};

function showFavorite(): void {
  const favorite = !!studio.project.favorite;
  const star = $("library-star");
  star.textContent = favorite ? "★" : "☆";
  star.setAttribute("aria-pressed", String(favorite));
}

async function open(project: Project | string): Promise<void> {
  dialog().close();
  try {
    await replaceProject(project);
  } catch (err) {
    status(err instanceof Error ? err.message : "Couldn't switch projects. Check the available space in this browser.");
  }
}

async function remove(project: Project): Promise<void> {
  const text = `Delete “${project.name}” from this browser? This can't be undone. Audio other projects use is kept.`;
  if (!(await ask({ text, yes: "Delete", danger: true }))) return;
  try {
    await removeProject(project.id);
    await refresh();
    input("project-search").focus();
  } catch {
    notice("Couldn't delete this project. Check whether it is open in another tab.");
  }
}

function row(p: Project): HTMLLIElement {
  const li = document.createElement("li");
  const button = document.createElement("button");
  button.type = "button";
  button.className = "library-item";
  button.textContent = (p.favorite ? "★ " : "") + p.name;
  button.setAttribute("aria-label", "Open " + p.name);
  const details = document.createElement("span");
  const count = p.tracks.length;
  const date = new Date(p.savedAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
  details.textContent = `${count} ${count === 1 ? "track" : "tracks"} · ${date}`;
  button.append(details);
  button.addEventListener("click", () => void open(p.id));
  const del = document.createElement("button");
  del.type = "button";
  del.className = "btn btn-ghost btn-sm";
  del.textContent = "Delete";
  del.setAttribute("aria-label", "Delete " + p.name);
  del.addEventListener("click", () => void remove(p));
  li.append(button, del);
  return li;
}

let controller = new AbortController();
async function refresh(): Promise<void> {
  controller.abort();
  controller = new AbortController();
  const { signal } = controller;
  const search = input("project-search");
  const list = $("project-list");
  list.replaceChildren();
  try {
    const projects = (await listProjects()).filter((p) => p.id !== studio.project.id);
    if (signal.aborted) return;
    const filter = () => {
      const query = search.value.trim().toLocaleLowerCase();
      const matches = projects.filter((p) => p.name.toLocaleLowerCase().includes(query));
      list.replaceChildren(...matches.map(row));
      if (!projects.length) notice("Your other projects will appear here.");
      else if (!matches.length) notice("No matching projects.");
      else notice("Open a project · Favorites first");
    };
    search.addEventListener("input", filter, { signal });
    filter();
  } catch {
    notice("Couldn't read saved projects in this browser.");
  }
}

export function initLibrary(waitForAudio: () => Promise<void>): void {
  const name = input("library-name");
  $("project-menu").addEventListener("click", async () => {
    await waitForAudio();
    name.value = studio.project.name;
    input("project-search").value = "";
    showFavorite();
    dialog().showModal();
    await refresh();
  });
  name.addEventListener("change", () => {
    const title = name.value.trim() || "Untitled project";
    name.value = title;
    input("project-name").value = title;
    studio.project.name = title;
    changed();
  });
  $("library-star").addEventListener("click", () => {
    studio.project.favorite = !studio.project.favorite;
    showFavorite();
    changed();
  });
  $("project-copy").addEventListener("click", () => {
    const p = studio.project;
    void open({ ...p, id: newId(), name: p.name + " (copy)", favorite: false });
  });
}
