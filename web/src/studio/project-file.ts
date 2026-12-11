/**
 * A project as one file (.lacquer), to keep, move to another computer or
 * share: a line naming the format, the header's length (4 bytes), the
 * header as JSON (the project and its files' sizes), then each source file
 * as it was imported or recorded.
 */

import { upgrade, type Project } from "./model";
import { getSourceFile } from "./store";

const MAGIC = "LACQUER STUDIO 1\n";
export const EXTENSION = ".lacquer";

interface Header {
  project: Project;
  files: { id: string; size: number; type: string }[];
}

export async function projectToFile(p: Project): Promise<Blob> {
  const blobs: Blob[] = [];
  for (const s of p.sources) {
    const blob = await getSourceFile(s.id);
    if (!blob) throw new Error(`The audio of “${s.name}” is missing from this browser.`);
    blobs.push(blob);
  }
  const files = p.sources.map((s, i) => ({ id: s.id, size: blobs[i].size, type: blobs[i].type }));
  const header = new TextEncoder().encode(JSON.stringify({ project: p, files } satisfies Header));
  const length = new Uint8Array(4);
  new DataView(length.buffer).setUint32(0, header.length, true);
  return new Blob([MAGIC, length, header, ...blobs], { type: "application/octet-stream" });
}

/** Reads a .lacquer file. Throws if it isn't one. */
export async function projectFromFile(file: Blob): Promise<{ project: Project; files: Map<string, Blob> }> {
  const start = MAGIC.length;
  const magic = await file.slice(0, start).text();
  if (magic !== MAGIC) throw new Error("That isn't a Lacquer Studio project file.");
  const size = new DataView(await file.slice(start, start + 4).arrayBuffer()).getUint32(0, true);
  const header = JSON.parse(await file.slice(start + 4, start + 4 + size).text()) as Header;
  if (!header.project || !Array.isArray(header.project.tracks)) throw new Error("The project file is damaged.");
  const files = new Map<string, Blob>();
  let at = start + 4 + size;
  for (const f of header.files) {
    files.set(f.id, file.slice(at, at + f.size, f.type));
    at += f.size;
  }
  if (at > file.size) throw new Error("The project file is cut short; some audio is missing.");
  return { project: upgrade(header.project), files };
}
