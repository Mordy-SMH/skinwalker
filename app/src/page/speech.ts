import type { Piece } from "../core/cues.ts";
import type { Part, Sound, Spoken } from "../core/narrator.ts";

/** How a character talks: what they say, their face and their mouth. */
export interface Speaker {
  text(more: string): void;
  mood(name: string): void;
  gesture(name: string): void;
  /** For words without a sound. */
  mouth(visemes: Record<string, number>): void;
  /** Play a sound, with the mouth moving along. `ended` is called unless it is stopped. */
  play(sound: Sound, ended: () => void): Playing;
}

/** A sound that is being heard. */
export interface Playing {
  /** From 0 to 1. */
  progress(): number;
  stop(): void;
}

const VOWELS: Record<string, string> = { a: "aa", e: "ee", i: "ih", o: "oh", u: "ou", y: "ih" };
const LETTERS_PER_SECOND = 42;

/**
 * Plays a reply at talking speed, so moods change at the right word and the
 * mouth moves along. Where a line has a sound, that sets the speed.
 */
export class Speech {
  private parts: Part[] = [];
  /** The line being heard, which is no longer in `parts`. */
  private line: { left: Piece[]; letters: number; shown: number; playing: Playing } | null = null;
  private spare = 0;
  private quietAt = 0;
  private clock = 0;

  constructor(
    private readonly speaker: Speaker,
    /** While nobody can see the page, `update` isn't called. Sounds go on, and words don't wait. */
    private readonly hidden: () => boolean = () => false,
  ) {}

  get talking(): boolean {
    return !!this.line || this.parts.length > 0;
  }

  /** Whether there is something to hear. */
  get audible(): boolean {
    return !!this.line;
  }

  add(part: Part): void {
    this.parts.push(part);
    this.carryOn();
  }

  /** Say everything that is left at once, without the sounds and gestures. */
  finish(): void {
    const left = this.parts.splice(0).flatMap((part) => (part.type === "spoken" ? part.pieces : part));
    if (this.line) {
      this.line.playing.stop();
      left.unshift(...this.line.left);
      this.line = null;
    }
    for (const piece of left) this.show(piece, false);
  }

  /** Go as far as possible without `update`. Call it when the page is hidden. */
  carryOn(): void {
    while (!this.line && this.parts.length) {
      const part = this.parts[0]!;
      if (part.type !== "spoken" && !this.hidden()) return;
      this.parts.shift();
      if (part.type === "spoken") this.hear(part);
      else this.show(part, false);
    }
  }

  update(seconds: number): void {
    this.clock += seconds;
    let said = "";
    if (this.line) {
      const { left, letters, playing } = this.line;
      const due = Math.floor(playing.progress() * letters) - this.line.shown;
      this.line.shown += this.reveal(left, due).length;
    } else {
      // Catch up when the reply arrives much faster than it is spoken.
      const next = this.parts.findIndex((part) => part.type === "spoken");
      const typed = this.parts.splice(0, next < 0 ? Infinity : next) as Piece[];
      this.spare += seconds * LETTERS_PER_SECOND * Math.max(1, lettersIn(typed) / 160);
      said = this.reveal(typed, Math.floor(this.spare));
      this.spare = typed.length ? this.spare - said.length : 0;
      this.parts.unshift(...typed);
      this.carryOn();
    }

    const vowel = [...said.toLowerCase()].findLast((letter) => letter in VOWELS);
    if (vowel) {
      this.speaker.mouth({ [VOWELS[vowel]!]: 0.7 });
      this.quietAt = this.clock + 0.12;
    } else if (this.quietAt && this.clock > this.quietAt) {
      this.speaker.mouth({});
      this.quietAt = 0;
    }
  }

  private hear({ pieces, sound }: Spoken): void {
    const left = [...pieces];
    const playing = this.speaker.play(sound, () => {
      this.line = null;
      for (const piece of left) this.show(piece, !this.hidden());
      this.carryOn();
    });
    this.line = { left, letters: lettersIn(pieces), shown: 0, playing };
  }

  /** Show pieces up to this many letters, with the cues on the way, and take them off the list. */
  private reveal(pieces: Piece[], letters: number): string {
    let said = "";
    let unseen = "";
    while (pieces.length) {
      const piece = pieces[0]!;
      if (piece.type === "text" && !piece.quiet) {
        const more = piece.text.slice(0, Math.max(letters - said.length, 0));
        said += more;
        unseen += more;
        if (more.length < piece.text.length) {
          pieces[0] = { type: "text", text: piece.text.slice(more.length) };
          break;
        }
      } else {
        // The words before a cue, or before code, come first on screen too.
        if (unseen) this.speaker.text(unseen);
        unseen = "";
        this.show(piece, true);
      }
      pieces.shift();
    }
    if (unseen) this.speaker.text(unseen);
    return said;
  }

  private show(piece: Piece, gestures: boolean): void {
    if (piece.type === "text") this.speaker.text(piece.text);
    else if (piece.type === "mood") this.speaker.mood(piece.mood);
    else if (gestures) this.speaker.gesture(piece.gesture);
  }
}

const lettersIn = (pieces: Piece[]): number =>
  pieces.reduce((sum, piece) => sum + (piece.type === "text" && !piece.quiet ? piece.text.length : 0), 0);
