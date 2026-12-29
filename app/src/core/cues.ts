/** A reply, taken apart: words, and what the body does in between. */
export type Piece = { type: "text"; text: string; /** To be read, not said, such as code. */ quiet?: true } | { type: "mood"; mood: string } | { type: "gesture"; gesture: string };

export const moodTag = (mood: string): string => `[${mood}]`;
/** Moods and gestures can share a name, such as "surprised", so gestures say "do". */
export const gestureTag = (gesture: string): string => `[do ${gesture}]`;

/** Picks mood and gesture tags out of a reply while it streams in. */
export class CueReader {
  private held = "";
  /** The text so far ends in a gap, so a space after a tag would double it. */
  private gap = true;
  private afterTag = false;
  private readonly tags = new Map<string, Piece>();

  constructor(
    moods: readonly string[],
    gestures: readonly string[],
    private readonly emit: (piece: Piece) => void,
  ) {
    for (const mood of moods) this.tags.set(moodTag(mood).toLowerCase(), { type: "mood", mood });
    for (const gesture of gestures) this.tags.set(gestureTag(gesture).toLowerCase(), { type: "gesture", gesture });
  }

  push(chunk: string): void {
    this.held += chunk;
    for (;;) {
      const open = this.held.indexOf("[");
      if (open < 0) return this.release(this.held.length);
      this.release(open);
      const close = this.held.indexOf("]") + 1;
      const cue = close ? this.tags.get(this.held.slice(0, close).toLowerCase()) : undefined;
      if (cue) {
        this.held = this.held.slice(close);
        this.afterTag = true;
        this.emit(cue);
      } else if (close || !this.couldBeTag()) this.release(1);
      else return;
    }
  }

  /** The reply is over, so whatever is still held was never a tag. */
  end(): void {
    this.release(this.held.length);
  }

  private couldBeTag(): boolean {
    const start = this.held.toLowerCase();
    return [...this.tags.keys()].some((tag) => tag.startsWith(start));
  }

  private release(length: number): void {
    let text = this.held.slice(0, length);
    this.held = this.held.slice(length);
    if (this.afterTag && this.gap) text = text.trimStart();
    if (!text) return;
    this.afterTag = false;
    this.gap = /\s$/.test(text);
    this.emit({ type: "text", text });
  }
}
