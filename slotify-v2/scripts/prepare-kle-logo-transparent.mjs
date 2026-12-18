import { readFileSync, writeFileSync } from 'node:fs';
import { deflateSync, inflateSync } from 'node:zlib';

const inputPath = new URL('../frontend/public/assets/kle-tech-horizontal.png', import.meta.url);
const outputPath = new URL('../frontend/public/assets/kle-tech-horizontal-transparent.png', import.meta.url);
const source = readFileSync(inputPath);
const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
if (!source.subarray(0, 8).equals(pngSignature)) throw new Error('Input is not a PNG image.');

let cursor = 8;
let header;
const compressed = [];
while (cursor < source.length) {
  const length = source.readUInt32BE(cursor);
  const type = source.toString('ascii', cursor + 4, cursor + 8);
  const data = source.subarray(cursor + 8, cursor + 8 + length);
  if (type === 'IHDR') header = data;
  if (type === 'IDAT') compressed.push(data);
  cursor += length + 12;
  if (type === 'IEND') break;
}
if (!header) throw new Error('PNG header is missing.');

const width = header.readUInt32BE(0);
const height = header.readUInt32BE(4);
const bitDepth = header[8];
const colorType = header[9];
const interlace = header[12];
if (bitDepth !== 8 || colorType !== 2 || interlace !== 0) {
  throw new Error(`Unsupported PNG layout: bitDepth=${bitDepth}, colorType=${colorType}, interlace=${interlace}`);
}

const bytesPerPixel = 3;
const stride = width * bytesPerPixel;
const decoded = inflateSync(Buffer.concat(compressed));
const rows = [];
let offset = 0;
let prior = Buffer.alloc(stride);
const paeth = (a, b, c) => {
  const estimate = a + b - c;
  const da = Math.abs(estimate - a);
  const db = Math.abs(estimate - b);
  const dc = Math.abs(estimate - c);
  return da <= db && da <= dc ? a : db <= dc ? b : c;
};

for (let y = 0; y < height; y += 1) {
  const filter = decoded[offset++];
  const row = Buffer.from(decoded.subarray(offset, offset + stride));
  offset += stride;
  for (let i = 0; i < stride; i += 1) {
    const left = i >= bytesPerPixel ? row[i - bytesPerPixel] : 0;
    const above = prior[i];
    const upperLeft = i >= bytesPerPixel ? prior[i - bytesPerPixel] : 0;
    if (filter === 1) row[i] = (row[i] + left) & 255;
    else if (filter === 2) row[i] = (row[i] + above) & 255;
    else if (filter === 3) row[i] = (row[i] + Math.floor((left + above) / 2)) & 255;
    else if (filter === 4) row[i] = (row[i] + paeth(left, above, upperLeft)) & 255;
    else if (filter !== 0) throw new Error(`Unsupported PNG filter ${filter}.`);
  }
  rows.push(row);
  prior = row;
}

// Make near-white canvas pixels transparent. The white emblem artwork is kept
// by the edge-connected fill; the wordmark/tagline region is keyed separately
// below so enclosed white gaps inside letters do not become opaque white marks
// when the logo is placed over the campus photograph.
const total = width * height;
const background = new Uint8Array(total);
const queue = new Int32Array(total);
let head = 0;
let tail = 0;
const isBackground = index => {
  const x = index % width;
  const y = Math.floor(index / width);
  const row = rows[y];
  const at = x * bytesPerPixel;
  const red = row[at];
  const green = row[at + 1];
  const blue = row[at + 2];
  return Math.min(red, green, blue) >= 240 && Math.max(red, green, blue) - Math.min(red, green, blue) <= 22;
};
const enqueue = index => {
  if (!background[index] && isBackground(index)) {
    background[index] = 1;
    queue[tail++] = index;
  }
};
for (let x = 0; x < width; x += 1) {
  enqueue(x);
  enqueue((height - 1) * width + x);
}
for (let y = 1; y < height - 1; y += 1) {
  enqueue(y * width);
  enqueue(y * width + width - 1);
}
while (head < tail) {
  const index = queue[head++];
  const x = index % width;
  const y = Math.floor(index / width);
  if (x > 0) enqueue(index - 1);
  if (x + 1 < width) enqueue(index + 1);
  if (y > 0) enqueue(index - width);
  if (y + 1 < height) enqueue(index + width);
}

// Complete mark bounds measured from the original supplied asset (emblem,
// university name/tagline, and campus line). This trims only peripheral
// decorative artifacts; the original source file remains unchanged.
for (let y = 0; y < height; y += 1) {
  for (let x = 0; x < width; x += 1) {
    if (x < 450 || x > 1005 || y < 10 || y > 136) background[y * width + x] = 1;
  }
}

const rgbaRows = [];
for (let y = 0; y < height; y += 1) {
  const row = rows[y];
  const filtered = Buffer.alloc(1 + width * 4);
  filtered[0] = 0;
  for (let x = 0; x < width; x += 1) {
    const from = x * 3;
    const to = 1 + x * 4;
    let red = row[from];
    let green = row[from + 1];
    let blue = row[from + 2];
    const outsideArtwork = x < 450 || x > 1005 || y < 10 || y > 136;
    let alpha = background[y * width + x] || outsideArtwork ? 0 : 255;

    // The emblem contains intentional white artwork and stays untouched. The
    // wordmark and tagline contain dark artwork only, so convert neutral edge
    // pixels back to black with alpha instead of retaining white matte pixels.
    if (alpha && x >= 535) {
      const lightest = Math.max(red, green, blue);
      const darkest = Math.min(red, green, blue);
      if (lightest - darkest <= 22) {
        const luminance = Math.round((red + green + blue) / 3);
        alpha = Math.max(0, 255 - luminance);
        if (alpha < 18) alpha = 0;
        red = 0;
        green = 0;
        blue = 0;
      }
    }

    filtered[to] = red;
    filtered[to + 1] = green;
    filtered[to + 2] = blue;
    filtered[to + 3] = alpha;
  }
  rgbaRows.push(filtered);
}

const crcTable = new Uint32Array(256);
for (let n = 0; n < 256; n += 1) {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = (c & 1) ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  crcTable[n] = c >>> 0;
}
const crc32 = buffer => {
  let c = 0xffffffff;
  for (const byte of buffer) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const name = Buffer.from(type, 'ascii');
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const checksum = Buffer.alloc(4);
  checksum.writeUInt32BE(crc32(Buffer.concat([name, data])));
  return Buffer.concat([length, name, data, checksum]);
};

const rgbaHeader = Buffer.from(header);
rgbaHeader[9] = 6;
const result = Buffer.concat([
  pngSignature,
  chunk('IHDR', rgbaHeader),
  chunk('IDAT', deflateSync(Buffer.concat(rgbaRows))),
  chunk('IEND', Buffer.alloc(0)),
]);
writeFileSync(outputPath, result);
console.log(`Wrote alpha-cleaned logo derivative (${width}x${height}); source asset and canvas dimensions preserved.`);
