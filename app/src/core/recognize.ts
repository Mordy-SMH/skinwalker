/** Files in one message, at most, besides pictures. */
export const MOST_FILES = 10;
/** Bytes of one file, at most. */
export const FILE_SIZE = 512_000_000;
/** Bytes of a document or PDF, at most. Films can be bigger, because they are rarely read as a whole. */
const DOCUMENT_SIZE = 50_000_000;
/** Seconds of a video or sound, at most. */
export const FILE_LENGTH = 3600;
export const MOST_FRAMES = 20;
/** Seconds of sound the model gets at once, at most. */
export const MOST_SOUND = 120;
/** Bytes from the start of a file that `kindOf` wants. */
export const START = 65_536;

/** How a file can be opened. The character learns only the name and size of an "other" one. */
export type FileKind = "video" | "sound" | "pdf" | "document" | "other";

interface Measured {
  /** The name the user's file had. */
  name: string;
  /** Only for a video or sound. */
  seconds?: number;
  /** Only for a video. */
  width?: number;
  height?: number;
}

/** A file the user is sending. */
export interface NewFile extends Measured {
  /** Where it is on the PC. */
  path: string;
}

/** A file that is kept with a chat. */
export interface ChatFile extends Measured {
  /** Its address in Chats, like a picture's. Empty for an "other" file, which isn't kept. */
  file: string;
  size: number;
  kind: FileKind;
}

/** Whether this looks like text. The start of a file is enough. */
export function isText(bytes: Uint8Array): boolean {
  if (wide(bytes)) return true;
  const start = bytes.subarray(0, START);
  let odd = 0;
  for (const byte of start) {
    if (byte === 0) return false;
    // Tab, line ends, form feed and the colors of a terminal are fine.
    if (byte < 32 && ![9, 10, 12, 13, 27].includes(byte)) odd++;
  }
  return odd * 100 <= start.length;
}

/** Windows still writes some text files with two bytes for each letter. */
export const wide = (bytes: Uint8Array): "utf-16le" | "utf-16be" | null =>
  bytes[0] === 0xff && bytes[1] === 0xfe ? "utf-16le" : bytes[0] === 0xfe && bytes[1] === 0xff ? "utf-16be" : null;

/** What a file is, from its first bytes. Its name can be wrong, so it doesn't count. */
export function kindOf(start: Uint8Array): FileKind {
  const at = (from: number, text: string) => [...text].every((letter, i) => start[from + i] === letter.charCodeAt(0));
  if (at(0, "%PDF-")) return "pdf";
  if (at(0, "PK\x03\x04")) return "document";
  if (at(4, "ftyp")) return at(8, "M4A") || at(8, "M4B") ? "sound" : /^(hei|hev|mif|msf|avi)/.test(String.fromCharCode(...start.slice(8, 11))) ? "other" : "video";
  if (at(0, "\x1a\x45\xdf\xa3")) return "video";
  if (at(0, "ID3") || at(0, "OggS") || at(0, "fLaC") || (at(0, "RIFF") && at(8, "WAVE"))) return "sound";
  // MP3 and AAC without anything before the sound.
  if (start[0] === 0xff && [0xfb, 0xfa, 0xf3, 0xf2, 0xf1, 0xf9].includes(start[1]!)) return "sound";
  return start.length && isText(start) ? "document" : "other";
}

/** The same, once its size is known and it was tried to play the file. */
export function settle(kind: FileKind, { size, seconds, width }: Pick<ChatFile, "size" | "seconds" | "width">): FileKind {
  if (kind !== "other" && size > (kind === "video" || kind === "sound" ? FILE_SIZE : DOCUMENT_SIZE)) return "other";
  if (kind !== "video" && kind !== "sound") return kind;
  if (!seconds || seconds > FILE_LENGTH) return "other";
  // A film without a picture is a sound.
  return width ? kind : "sound";
}
