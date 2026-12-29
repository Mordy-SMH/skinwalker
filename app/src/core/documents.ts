import { inflateRawSync } from "node:zlib";
import { isText, wide } from "./recognize.ts";

/** Bytes a file inside another one may grow to. A tiny archive can hold a huge file. */
const MOST = 50_000_000;

/**
 * The text of a file: plain text, code, or a Word, PowerPoint, Excel or OpenDocument file.
 * Null if it holds none that can be read. The app only reads: nothing in the file is ever run.
 */
export function textOf(bytes: Uint8Array): string | null {
  if (!isZip(bytes)) return isText(bytes) ? decode(bytes) : null;
  const zip = new Zip(bytes);
  if (zip.has("word/document.xml")) return word(zip.text("word/document.xml"));
  if (zip.has("ppt/presentation.xml")) return slides(zip);
  if (zip.has("xl/workbook.xml")) return sheets(zip);
  if (zip.has("content.xml") && zip.has("mimetype")) return openDocument(zip.text("content.xml"));
  return null;
}

export const isZip = (bytes: Uint8Array): boolean => [0x50, 0x4b, 3, 4].every((byte, i) => bytes[i] === byte);

function decode(bytes: Uint8Array): string {
  try {
    return new TextDecoder(wide(bytes) ?? "utf-8", { fatal: true }).decode(bytes);
  } catch {
    // Older than Unicode.
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

/** Reads a zip archive, which Office files are too. */
export class Zip {
  private readonly entries = new Map<string, { method: number; packed: number; size: number; at: number }>();
  private readonly bytes: Buffer;

  constructor(bytes: Uint8Array) {
    this.bytes = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const end = this.bytes.lastIndexOf("PK\x05\x06", undefined, "latin1");
    if (end < 0) throw new Error("The archive is damaged.");
    let at = this.bytes.readUInt32LE(end + 16);
    for (let left = this.bytes.readUInt16LE(end + 10); left > 0; left--) {
      if (this.bytes.readUInt32LE(at) !== 0x02014b50) throw new Error("The archive is damaged.");
      const length = (offset: number) => this.bytes.readUInt16LE(at + offset);
      this.entries.set(this.bytes.toString("utf8", at + 46, at + 46 + length(28)), {
        method: length(10),
        packed: this.bytes.readUInt32LE(at + 20),
        size: this.bytes.readUInt32LE(at + 24),
        at: this.bytes.readUInt32LE(at + 42),
      });
      at += 46 + length(28) + length(30) + length(32);
    }
  }

  /** The files in it, with their sizes. */
  list(): { name: string; size: number }[] {
    return [...this.entries].filter(([name]) => !name.endsWith("/")).map(([name, { size }]) => ({ name, size }));
  }

  has(name: string): boolean {
    return this.entries.has(name);
  }

  read(name: string): Buffer {
    const entry = this.entries.get(name);
    if (!entry) throw new Error(`There is no "${name}" in it.`);
    if (entry.size > MOST) throw new Error(`"${name}" is too big.`);
    const start = entry.at + 30 + this.bytes.readUInt16LE(entry.at + 26) + this.bytes.readUInt16LE(entry.at + 28);
    const packed = this.bytes.subarray(start, start + entry.packed);
    if (entry.method === 0) return packed;
    if (entry.method !== 8) throw new Error(`"${name}" is packed in a way that can't be read.`);
    return inflateRawSync(packed, { maxOutputLength: MOST });
  }

  text(name: string): string {
    return this.read(name).toString("utf8");
  }
}

const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const plain = (xml: string): string =>
  xml.replace(/&(?:#x([0-9a-f]+)|#(\d+)|(\w+));/gi, (whole, hex, number, name) => {
    const code = hex ? parseInt(hex, 16) : number ? Number(number) : null;
    if (code !== null) return code <= 0x10ffff ? String.fromCodePoint(code) : "";
    return NAMED[name] ?? whole;
  });
const tidy = (text: string): string => text.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();

/** Take the pieces that match, in order: the text in the first group, and what to put for the others. */
function pieces(xml: string, rule: RegExp, others: (tag: string) => string): string {
  return [...xml.matchAll(rule)].map(([tag, text]) => (text === undefined ? others(tag) : plain(text))).join("");
}

function word(xml: string): string {
  const text = pieces(xml, /<w:t(?: [^>]*)?>([^<]*)<\/w:t>|<w:tab\/>|<w:br\b[^>]*>|<\/w:(?:p|tc|tr)>/g, (tag) =>
    tag === "<w:tab/>" || tag === "</w:tc>" ? "\t" : "\n",
  );
  return tidy(text.replace(/\n\t/g, "\t"));
}

function slides(zip: Zip): string {
  const numbers = zip.list().flatMap(({ name }) => /^ppt\/slides\/slide(\d+)\.xml$/.exec(name)?.[1] ?? []);
  return numbers
    .map(Number)
    .sort((a, b) => a - b)
    .map((number) => {
      const xml = zip.text(`ppt/slides/slide${number}.xml`);
      return `Slide ${number}:\n${tidy(pieces(xml, /<a:t(?: [^>]*)?>([^<]*)<\/a:t>|<a:br\b[^>]*>|<\/a:p>/g, () => "\n"))}`;
    })
    .join("\n\n");
}

const attribute = (tag: string, name: string): string => plain(new RegExp(`(?:^|\\s)${name}="([^"]*)"`).exec(tag)?.[1] ?? "");
const textsIn = (xml: string): string => [...xml.matchAll(/<t(?: [^>]*)?>([^<]*)<\/t>/g)].map(([, text]) => plain(text!)).join("");

function sheets(zip: Zip): string {
  const shared = zip.has("xl/sharedStrings.xml")
    ? [...zip.text("xl/sharedStrings.xml").matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)].map(([, xml]) => textsIn(xml!))
    : [];
  const links = zip.has("xl/_rels/workbook.xml.rels") ? zip.text("xl/_rels/workbook.xml.rels") : "";
  const files = new Map([...links.matchAll(/<Relationship\s([^>]*)>/g)].map(([, tag]) => [attribute(tag!, "Id"), attribute(tag!, "Target")]));
  return [...zip.text("xl/workbook.xml").matchAll(/<sheet\s([^>]*)>/g)]
    .map(([, tag]) => {
      const target = files.get(attribute(tag!, "r:id")) ?? "";
      const file = target.startsWith("/") ? target.slice(1) : `xl/${target}`;
      const rows = zip.has(file) ? [...zip.text(file).matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)] : [];
      return `Sheet "${attribute(tag!, "name")}":\n${rows.map(([, row]) => cells(row!, shared)).filter((line) => line.trim()).join("\n")}`;
    })
    .join("\n\n");
}

/** One row, with a tab between columns. */
function cells(row: string, shared: string[]): string {
  let line = "";
  let column = 1;
  for (const [, tag, inside = ""] of row.matchAll(/<c\b((?:\s[^>]*?)?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
    const letters = /^[A-Z]+/.exec(attribute(tag!, "r"))?.[0];
    const at = letters ? [...letters].reduce((sum, letter) => sum * 26 + letter.charCodeAt(0) - 64, 0) : column;
    line += "\t".repeat(Math.min(Math.max(at - column, 0), 100));
    column = at;
    const value = plain(/<v\b[^>]*>([^<]*)<\/v>/.exec(inside)?.[1] ?? "");
    const type = attribute(tag!, "t");
    line += type === "s" ? (shared[Number(value)] ?? "") : type === "inlineStr" ? textsIn(inside) : value;
  }
  return line;
}

function openDocument(xml: string): string {
  const body = xml.slice(Math.max(xml.indexOf("<office:body"), 0));
  const marked = body
    .replace(/<text:tab\b[^>]*>/g, "\t")
    .replace(/<text:s\b[^>]*>/g, " ")
    .replace(/<text:line-break\b[^>]*>|<\/text:[ph]>|<\/table:table-row>/g, "\n")
    .replace(/<\/table:table-cell>/g, "\t");
  return tidy(plain(marked.replace(/<[^>]*>/g, "")).replace(/\n\t/g, "\t"));
}
