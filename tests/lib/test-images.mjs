// Zero-dependency valid PNG & baseline JPEG image generators for Arshfa E2E tests.
// Produces real, standard-compliant images decodable by Rust `image` crate and browsers,
// with distinct dimensions & pixel colors per page so PDF page count & lopdf reorder/delete
// can be verified down to individual page geometry.
import zlib from "node:zlib";

// Precomputed CRC32 table for PNG chunks
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(typeStr, dataBuf) {
  const typeBuf = Buffer.from(typeStr, "ascii");
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(dataBuf.length, 0);
  const crcInput = Buffer.concat([typeBuf, dataBuf]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBuf, typeBuf, dataBuf, crcBuf]);
}

/**
 * Generates a valid 8-bit RGB PNG Buffer with distinct dimensions and visual stripe pattern.
 * @param {{ width?: number, height?: number, r?: number, g?: number, b?: number, pageMarker?: number }} opts
 * @returns {Buffer}
 */
export function createTestPng({
  width = 240,
  height = 320,
  r = 245,
  g = 247,
  b = 250,
  pageMarker = 1,
} = {}) {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth: 8
  ihdr[9] = 2; // color type: 2 (truecolor RGB)
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace

  const stride = 1 + width * 3;
  const raw = Buffer.alloc(stride * height);
  const accentR = (pageMarker * 53) & 0xff;
  const accentG = (pageMarker * 97) & 0xff;
  const accentB = (pageMarker * 149) & 0xff;

  for (let y = 0; y < height; y++) {
    const rowOffset = y * stride;
    raw[rowOffset] = 0; // filter type 0 (None)
    const isHeaderBand = y >= 16 && y < 16 + ((pageMarker % 5) + 1) * 12;
    for (let x = 0; x < width; x++) {
      const px = rowOffset + 1 + x * 3;
      const isBorder = x < 6 || x >= width - 6 || y < 6 || y >= height - 6;
      if (isBorder || (isHeaderBand && x >= 16 && x < width - 16)) {
        raw[px] = accentR;
        raw[px + 1] = accentG;
        raw[px + 2] = accentB;
      } else {
        raw[px] = r;
        raw[px + 1] = g;
        raw[px + 2] = b;
      }
    }
  }

  const compressed = zlib.deflateSync(raw, { level: 6 });
  return Buffer.concat([
    signature,
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", compressed),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

/**
 * Generates a valid baseline 8x8 grayscale JPEG (SOI..EOI) decodable by standard JPEG decoders
 * including Rust's `image` / `jpeg-decoder` / `zune-jpeg` crates.
 * @param {number} shadeByte - DC luminance selector (varies image slightly)
 * @returns {Buffer}
 */
export function createMinimalValidJpeg(shadeByte = 0) {
  // Standard minimal valid 1x1 baseline YCbCr JPEG using canonical Huffman & Quantization tables
  const hex =
    "ffd8ffe000104a46494600010101004800480000" +
    "ffdb004300" +
    "080606070605080707070909080a0c140d0c0b0b0c1912130f141d1a1f1e1d1a1c1c20242e2720222c231c1c2837292c30313434341f27393d38323c2e333432" +
    "ffc0000b080001000101011100" +
    "ffc4001f0000010501010101010100000000000000000102030405060708090a0b" +
    "ffc400b5100002010303020403050504040000017d" +
    "01020300041105122131410613516107227114328191a1082342b1c11552d1f02433627282090a161718191a25262728292a3435363738393a434445464748494a535455565758595a636465666768696a737475767778797a838485868788898a92939495969798999aa2a3a4a5a6a7a8a9aab2b3b4b5b6b7b8b9bac2c3c4c5c6c7c8c9cad2d3d4d5d6d7d8d9dae1e2e3e4e5e6e7e8e9eaf1f2f3f4f5f6f7f8f9fa" +
    "ffda0008010100003f00" +
    (shadeByte % 2 === 0 ? "7f" : "5f") +
    "ffd9";
  return Buffer.from(hex, "hex");
}
