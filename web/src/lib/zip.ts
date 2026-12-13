/**
 * A .zip file of several files, stored without compression (WAV audio barely
 * compresses, and this keeps it fast and small). Classic zip, so each file and
 * the whole archive must stay under 4 GB.
 */

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** A header of little-endian fields: [value, bytes] pairs. */
function header(fields: [number, 2 | 4][], name: Uint8Array): Uint8Array<ArrayBuffer> {
  const size = fields.reduce((n, [, b]) => n + b, 0);
  const out = new Uint8Array(size + name.length);
  const view = new DataView(out.buffer);
  let at = 0;
  for (const [value, bytes] of fields) {
    if (bytes === 2) view.setUint16(at, value, true);
    else view.setUint32(at, value, true);
    at += bytes;
  }
  out.set(name, size);
  return out;
}

/** Zips `files` (name and contents) into one Blob. */
export async function zip(files: { name: string; blob: Blob }[]): Promise<Blob> {
  const parts: BlobPart[] = [];
  const central: Uint8Array<ArrayBuffer>[] = [];
  let offset = 0;
  for (const file of files) {
    const data = new Uint8Array(await file.blob.arrayBuffer());
    const name = new TextEncoder().encode(file.name);
    const crc = crc32(data);
    // Version 2.0, flag bit 11 (UTF-8 names), stored, no date.
    const common: [number, 2 | 4][] = [
      [20, 2],
      [0x0800, 2],
      [0, 2],
      [0, 2],
      [0x21, 2],
      [crc, 4],
      [data.length, 4],
    ];
    const local = header([[0x04034b50, 4], ...common, [data.length, 4], [name.length, 2], [0, 2]], name);
    const entry = [[0x02014b50, 4], [20, 2], ...common, [data.length, 4], [name.length, 2], [0, 2], [0, 2]];
    central.push(header([...(entry as [number, 2 | 4][]), [0, 2], [0, 2], [0, 4], [offset, 4]], name));
    parts.push(local, data);
    offset += local.length + data.length;
  }
  const size = central.reduce((n, c) => n + c.length, 0);
  const end = header(
    [
      [0x06054b50, 4],
      [0, 2],
      [0, 2],
      [files.length, 2],
      [files.length, 2],
      [size, 4],
      [offset, 4],
      [0, 2],
    ],
    new Uint8Array(0),
  );
  return new Blob([...parts, ...central, end], { type: "application/zip" });
}
