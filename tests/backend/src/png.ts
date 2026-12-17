// Pictures a test makes for itself: a PNG the API can hash, unlike the suite's 1x1 (`PNG` in ./client), which Copy
// Protection never compares.
import { deflateSync } from "node:zlib";

export type Rgb = [number, number, number];

/**
 * A PNG in two colours: stripes an eighth of its side wide, a diagonal split, or flat (which is never compared). Two
 * calls with the same pattern and the brighter colour in the same place hash alike, whatever the size and the shades.
 */
export function png(a: Rgb, b: Rgb, size = 32, pattern: "diagonal" | "stripes" | "flat" = "stripes") {
  const rows: number[] = [];
  for (let y = 0; y < size; y++) {
    rows.push(0);
    for (let x = 0; x < size; x++) rows.push(...(pattern === "flat" ? a : pattern === "stripes" ? (Math.floor((x * 8) / size) % 2 ? a : b) : x + y < size ? a : b));
  }
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body) >>> 0);
    return Buffer.concat([len, body, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return new Uint8Array(Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(Buffer.from(rows))), chunk("IEND", Buffer.alloc(0)),
  ]));
}

function crc32(buf: Buffer) {
  let c = ~0;
  for (const byte of buf) {
    c ^= byte;
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c;
}
