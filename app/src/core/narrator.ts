import type { Piece } from "./cues.ts";
import { closes } from "./markdown.ts";

/** Something to hear: 16-bit mono samples, and how many of them make a second. */
export interface Sound {
  rate: number;
  samples: ArrayBuffer;
}

/** A line of a reply with the sound of it. The cues in it belong where they stand between the words. */
export interface Spoken {
  type: "spoken";
  pieces: Piece[];
  sound: Sound;
}

export type Part = Piece | Spoken;

/** Letters a line needs. Shorter ones join the next, because a voice needs a few words to sound natural. */
const ENOUGH = 20;
/** Letters after which a line may end at a comma, and after which it ends at any space. */
const LONG = 160;
const TOO_LONG = 240;

/** Gestures with a sound of their own, as OmniVoice writes them. */
const SOUNDS: Record<string, string> = { sigh: " [sigh] ", laugh: " [laughter] " };

/** Something that is shown and never said. */
interface Block {
  /** Whether it is over after this line. */
  ends(row: string, first: boolean): boolean;
}

/** The start of an item in a list. */
const ITEM = /^\s*(?:[-+*]|\d{1,3}[.)])[ \t]$/;

/** The block that starts here, if this is how its line starts. */
function blockAt(row: string, inList: boolean): Block | null {
  // Each of these counts line by line. What is indented under an item belongs to it.
  if (ITEM.test(row) || /^\s*(?:>|#{1,6}[ \t])$/.test(row) || (inList && /^(?: {2}|\t)$/.test(row))) return { ends: () => true };
  const mark = /^[\s>]*(`{3}|~{3}|\||\$\$|\\\[)$/.exec(row)?.[1];
  if (!mark) return null;
  // Each row of a table counts by itself.
  if (mark === "|") return { ends: () => true };
  if (mark === "$$" || mark === "\\[") {
    const close = mark === "$$" ? "$$" : "\\]";
    return { ends: (line, first) => line.includes(close, first ? line.indexOf(mark) + 2 : 0) };
  }
  let fence = mark;
  return {
    ends(line, first) {
      if (!first) return closes(line, fence);
      fence = /[`~]+/.exec(line)![0];
      // Code between backticks on one line is part of a sentence.
      return fence[0] === "`" && line.trim().slice(fence.length).includes("`");
    },
  };
}

/**
 * Cuts a reply into lines while it streams in, and has each one spoken. Lines
 * come out in order. One without sound comes out as plain pieces, and so does
 * everything that isn't a plain sentence: code, tables, formulas, lists, headings and quotes.
 */
export class Narrator {
  private line: Piece[] = [];
  private words = "";
  /** The line of text so far, as it is written. */
  private row = "";
  private block: Block | null = null;
  private first = false;
  private inList = false;
  private queue: Promise<void> = Promise.resolve();
  private hushed = false;
  private readonly silence: Promise<null>;
  private silent!: () => void;

  constructor(
    /** Resolves to null if there is no voice for it. */
    private readonly speak: (words: string) => Promise<Sound | null>,
    private readonly show: (part: Part) => void,
  ) {
    this.silence = new Promise((resolve) => (this.silent = () => resolve(null)));
  }

  add(piece: Piece): void {
    if (piece.type !== "text") return void this.line.push(piece);
    let start = 0;
    for (let i = 0; i < piece.text.length; i++) {
      const letter = piece.text[i]!;
      this.row += letter;
      const { block, row } = this;
      if (letter === "\n") this.row = "";
      if (block) {
        if (letter !== "\n") continue;
        if (block.ends(row, this.first)) this.block = null;
        this.first = false;
      } else {
        this.words += letter;
        this.block = blockAt(row, this.inList);
        if (ITEM.test(row)) this.inList = true;
        else if (/^\S/.test(row)) this.inList = false;
        this.first = !!this.block;
        if (!this.block && !lineEnds(this.words)) continue;
      }
      this.line.push(textPiece(piece.text.slice(start, i + 1), !!block));
      this.close();
      start = i + 1;
    }
    if (start < piece.text.length) this.line.push(textPiece(piece.text.slice(start), !!this.block));
  }

  /** The reply is over. Resolves once all of it has come out. */
  end(): Promise<void> {
    this.close();
    return this.queue;
  }

  /** Stop speaking. What is left comes out at once, as plain pieces. */
  hush(): void {
    this.hushed = true;
    this.silent();
  }

  private close(): void {
    const pieces = this.line;
    this.line = [];
    this.words = "";
    if (!pieces.length) return;
    const words = wordsOf(pieces);
    this.queue = this.queue.then(async () => {
      const sound = words && !this.hushed ? await Promise.race([this.speak(words), this.silence]) : null;
      if (sound) this.show({ type: "spoken", pieces, sound });
      else pieces.forEach(this.show);
    });
  }
}

const textPiece = (text: string, quiet: boolean): Piece => ({ type: "text", text, ...(quiet && { quiet }) });

function lineEnds(text: string): boolean {
  const { length } = text.trim();
  if (length < ENOUGH) return false;
  if (/([.!?…]["'”’)*_~]*\s|\n|[。！？])$/.test(text)) return true;
  return /\s$/.test(text) && (length > TOO_LONG || (length > LONG && /[,;:]\s$/.test(text)));
}

/** What to say out loud. Empty if there are no words. */
function wordsOf(pieces: Piece[]): string {
  const words = pieces
    .map((piece) => (piece.type === "text" ? (piece.quiet ? "" : piece.text) : piece.type === "gesture" ? (SOUNDS[piece.gesture] ?? "") : ""))
    .join("")
    .replace(/^[\s>]*(?:[-*_] *){3,}$/gm, "")
    // The start of a list, which isn't said, comes with the words before it.
    .replace(/(^|\n)\s*(?:[-+*]|\d{1,3}[.)])\s$/, "$1")
    // Of a link to a file, the file's name is enough.
    .replace(/\[([^\]]*)\]\(<?task:(?:[^()]|\([^()]*\))*\)/gi, (_, text: string) => text.replace(/^.*[\\/](?=[\p{L}\p{N}.])/u, ""))
    // Brackets would be read as instructions, so only the ones above may stay.
    .replace(/\[(?!(?:sigh|laughter)\] )([^\]]*)\](?:\([^)]*\))?/g, "$1")
    .replace(/https?:\/\/\S+/g, "link")
    .replace(/(\d) ?\* ?(?=\d)/g, "$1 times ")
    .replace(/(?<=[\p{L}\p{N}])_(?=[\p{L}\p{N}])/gu, " ")
    .replace(/\\[()]|\$\$/g, "")
    .replace(/[\\{}]/g, " ")
    .replace(/[\p{Extended_Pictographic}\p{Emoji_Modifier}\u200d\ufe0f*_~`#|<>]/gu, "")
    .replace(/\s+/g, " ")
    .trim();
  return /[\p{L}\p{N}]/u.test(words.replace(/\[\w+\]/g, "")) ? words : "";
}
