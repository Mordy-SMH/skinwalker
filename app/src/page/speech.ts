import type { Piece } from "../core/cues.ts";

/** How a character talks: what they say, their face and their mouth. */
export interface Speaker {
  text(more: string): void;
  mood(name: string): void;
  gesture(name: string): void;
  mouth(visemes: Record<string, number>): void;
}

const VOWELS: Record<string, string> = { a: "aa", e: "ee", i: "ih", o: "oh", u: "ou", y: "ih" };
const LETTERS_PER_SECOND = 42;

/**
 * Plays a reply at talking speed, so moods change at the right word and the
 * mouth moves along. A real voice can take over the mouth later.
 */
export class Speech {
  private pieces: Piece[] = [];
  private spare = 0;
  private quietAt = 0;
  private clock = 0;

  constructor(private readonly speaker: Speaker) {}

  get talking(): boolean {
    return this.pieces.length > 0;
  }

  add(piece: Piece): void {
    this.pieces.push(piece);
  }

  /** Say everything that is left at once, without the gestures. */
  finish(): void {
    for (const piece of this.pieces.splice(0))
      if (piece.type === "text") this.speaker.text(piece.text);
      else if (piece.type === "mood") this.speaker.mood(piece.mood);
  }

  update(seconds: number): void {
    this.clock += seconds;
    // Catch up when the reply arrives much faster than it is spoken.
    const waiting = this.pieces.reduce((sum, piece) => sum + (piece.type === "text" ? piece.text.length : 0), 0);
    this.spare += seconds * LETTERS_PER_SECOND * Math.max(1, waiting / 160);
    let said = "";
    while (this.pieces.length) {
      const piece = this.pieces[0]!;
      if (piece.type !== "text") {
        // The words before a cue come before it on screen too.
        if (said) this.speaker.text(said);
        said = "";
        if (piece.type === "mood") this.speaker.mood(piece.mood);
        else this.speaker.gesture(piece.gesture);
      } else {
        const count = Math.min(Math.floor(this.spare), piece.text.length);
        said += piece.text.slice(0, count);
        this.spare -= count;
        if (count < piece.text.length) {
          piece.text = piece.text.slice(count);
          break;
        }
      }
      this.pieces.shift();
    }
    if (!this.pieces.length) this.spare = 0;
    if (said) this.speaker.text(said);

    const vowel = [...said.toLowerCase()].findLast((letter) => letter in VOWELS);
    if (vowel) {
      this.speaker.mouth({ [VOWELS[vowel]!]: 0.7 });
      this.quietAt = this.clock + 0.12;
    } else if (this.quietAt && this.clock > this.quietAt) {
      this.speaker.mouth({});
      this.quietAt = 0;
    }
  }
}
