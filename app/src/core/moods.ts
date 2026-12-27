export type Piece = { type: "text"; text: string } | { type: "mood"; mood: string };

/** Picks `[mood]` tags out of a reply while it streams in. */
export class MoodReader {
  private held = "";
  /** The text so far ends in a gap, so a space after a tag would double it. */
  private gap = true;
  private afterMood = false;

  constructor(
    private readonly moods: readonly string[],
    private readonly emit: (piece: Piece) => void,
  ) {}

  push(chunk: string): void {
    this.held += chunk;
    for (;;) {
      const open = this.held.indexOf("[");
      if (open < 0) return this.release(this.held.length);
      this.release(open);
      const close = this.held.indexOf("]");
      const mood = close < 0 ? undefined : this.held.slice(1, close).toLowerCase();
      if (mood !== undefined && this.moods.includes(mood)) {
        this.held = this.held.slice(close + 1);
        this.afterMood = true;
        this.emit({ type: "mood", mood });
      } else if (close >= 0 || !this.couldBeMood()) this.release(1);
      else return;
    }
  }

  /** The reply is over, so whatever is still held was never a tag. */
  end(): void {
    this.release(this.held.length);
  }

  private couldBeMood(): boolean {
    const start = this.held.slice(1).toLowerCase();
    return this.moods.some((mood) => mood.startsWith(start));
  }

  private release(length: number): void {
    let text = this.held.slice(0, length);
    this.held = this.held.slice(length);
    if (this.afterMood && this.gap) text = text.trimStart();
    if (!text) return;
    this.afterMood = false;
    this.gap = /\s$/.test(text);
    this.emit({ type: "text", text });
  }
}
