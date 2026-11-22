import { inflateRawSync } from "node:zlib";

export const MAX_CV_BYTES = 5 * 1024 * 1024;

export type CvKind = "pdf" | "docx" | "text";

/** Which supported kind this file is, or null. Checks magic bytes, not just the name. */
export function cvKind(buf: Buffer, mime: string, filename: string): CvKind | null {
  const name = filename.toLowerCase();
  if (buf.subarray(0, 5).toString("latin1") === "%PDF-") return "pdf";
  if (buf.readUInt32LE(0) === 0x04034b50 && (name.endsWith(".docx") || mime.includes("wordprocessingml"))) return "docx";
  if (/\.(txt|md)$/.test(name) || mime === "text/plain" || mime === "text/markdown") return "text";
  return null;
}

/** Plain text of a user's CV (PDF, DOCX, TXT/MD). Throws a user-readable error on bad input. */
export async function extractCvText(buf: Buffer, mime: string, filename: string): Promise<string> {
  if (buf.length > MAX_CV_BYTES) throw new Error("CV is larger than 5 MB");
  if (buf.length < 8) throw new Error("File is empty");
  const kind = cvKind(buf, mime, filename);
  if (!kind) throw new Error("Unsupported file type: upload a PDF, DOCX, TXT or MD file");
  let text: string;
  if (kind === "pdf") {
    const { extractText } = await import("unpdf");
    text = (await extractText(new Uint8Array(buf), { mergePages: true })).text;
  } else if (kind === "docx") {
    text = docxText(buf);
  } else {
    text = buf.toString("utf8");
  }
  return text.replace(/\r/g, "").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
}

/** Read one entry from a zip archive via its central directory (stored or deflated). */
export function readZipEntry(buf: Buffer, entryName: string): Buffer | null {
  // End of central directory record: last 22+ bytes (comment up to 64k).
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65_557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return null;
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  for (let n = 0; n < count && p + 46 <= buf.length; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) return null;
    const method = buf.readUInt16LE(p + 10);
    const compSize = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const localOffset = buf.readUInt32LE(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nameLen).toString("utf8");
    if (name === entryName) {
      const dataStart = localOffset + 30 + buf.readUInt16LE(localOffset + 26) + buf.readUInt16LE(localOffset + 28);
      const data = buf.subarray(dataStart, dataStart + compSize);
      if (method === 0) return data;
      if (method === 8) return inflateRawSync(data);
      return null;
    }
    p += 46 + nameLen + extraLen + commentLen;
  }
  return null;
}

export function docxText(buf: Buffer): string {
  const xml = readZipEntry(buf, "word/document.xml");
  if (!xml) throw new Error("Not a readable DOCX file");
  return xml
    .toString("utf8")
    .replace(/<w:tab\/>/g, "\t")
    .replace(/<\/w:p>|<w:br\/>/g, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}
