import type { Look, Seen } from "../core/files.ts";

/** Reading a file takes a moment, but not this long. */
const PATIENCE = 90_000;

/** Has the page look into videos, sounds and PDFs, because the browser in it already knows how. */
export class Looker {
  private lastId = 0;
  private readonly waiting = new Map<number, (answer: Seen | string) => void>();

  constructor(private readonly send: (wanted: { id: number; look: Look }) => void) {}

  look(look: Look): Promise<Seen> {
    const id = ++this.lastId;
    return new Promise<Seen>((resolve, reject) => {
      const answer = (seen: Seen | string) => {
        clearTimeout(late);
        this.waiting.delete(id);
        if (typeof seen === "string") reject(new Error(seen));
        else resolve(seen);
      };
      const late = setTimeout(() => answer("It took too long."), PATIENCE);
      this.waiting.set(id, answer);
      this.send({ id, look });
    });
  }

  /** The page is done, or says what went wrong. */
  done(id: number, seen: Seen | string): void {
    this.waiting.get(id)?.(seen);
  }
}
