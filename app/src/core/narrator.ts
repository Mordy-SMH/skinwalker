import type { Piece } from "./cues.ts";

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

/**
 * Cuts a reply into lines while it streams in, and has each one spoken. Lines
 * come out in order. One without sound comes out as plain pieces.
 */
export class Narrator {
  private line: Piece[] = [];
  private words = "";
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
      this.words += piece.text[i];
      if (!lineEnds(this.words)) continue;
      this.line.push({ type: "text", text: piece.text.slice(start, i + 1) });
      this.close();
      start = i + 1;
    }
    if (start < piece.text.length) this.line.push({ type: "text", text: piece.text.slice(start) });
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

function lineEnds(text: string): boolean {
  const { length } = text.trim();
  if (length < ENOUGH) return false;
  if (/([.!?…]["'”’)*_~]*\s|\n|[。！？])$/.test(text)) return true;
  return /\s$/.test(text) && (length > TOO_LONG || (length > LONG && /[,;:]\s$/.test(text)));
}

/** What to say out loud. Empty if there are no words. */
function wordsOf(pieces: Piece[]): string {
  const words = pieces
    .map((piece) => (piece.type === "text" ? piece.text : piece.type === "gesture" ? (SOUNDS[piece.gesture] ?? "") : ""))
    .join("")
    // Brackets would be read as instructions, so only the ones above may stay.
    .replace(/\[(?!(?:sigh|laughter)\] )([^\]]*)\](?:\([^)]*\))?/g, "$1")
    .replace(/https?:\/\/\S+/g, "link")
    .replace(/[\p{Extended_Pictographic}\p{Emoji_Modifier}\u200d\ufe0f*_~`#|<>]/gu, "")
    .replace(/\s+/g, " ")
    .trim();
  return /[\p{L}\p{N}]/u.test(words.replace(/\[\w+\]/g, "")) ? words : "";
}
