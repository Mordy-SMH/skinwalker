/** Samples in a second. The speech model takes nothing else. */
export const RATE = 16_000;
/** Seconds of silence that end a message. Long enough to take a breath. */
export const PAUSE = 0.9;
/** After this many seconds of talking, any short gap cuts the sound, because the model is worse at long ones. */
export const LONG = 20;
/** Seconds to add before each part, because a soft first word is easily missed. */
const LEAD = 0.5;
/** Seconds of sound to keep while nobody talks. The finder looks back a little too. */
const KEEP = 2;

/** Finds the parts of a sound where someone talks. sherpa-onnx's `Vad` is one. */
export interface SpeechFinder {
  acceptWaveform(samples: Float32Array): void;
  isDetected(): boolean;
  isEmpty(): boolean;
  /** `start` counts samples since the last reset. */
  front(enableExternalBuffer: boolean): { start: number; samples: Float32Array };
  pop(): void;
  reset(): void;
}

export interface Heard {
  /** Whether someone is in the middle of a message. */
  hearing: boolean;
  /** A whole message, once it is over. */
  text?: string;
}

/** Turns what the microphone hears into messages. A pause ends one. */
export class Listener {
  private hearing = false;
  private words: string[] = [];
  private quiet = 0;
  /** The latest sound, and where it starts, counted as the finder does. */
  private recent = new Float32Array(0);
  private recentAt = 0;
  /** Where the last part ended. */
  private usedTo = 0;

  constructor(
    private readonly finder: SpeechFinder,
    /** Resolves to nothing if there are no words in it. */
    private readonly transcribe: (samples: Float32Array) => string,
    private readonly tell: (heard: Heard) => void,
  ) {}

  hear(samples: Float32Array): void {
    this.keep(samples);
    this.finder.acceptWaveform(samples);
    this.quiet = this.finder.isDetected() ? 0 : this.quiet + samples.length;
    if (!this.quiet && !this.hearing) this.tell({ hearing: (this.hearing = true) });
    let over = this.quiet >= PAUSE * RATE;
    while (!this.finder.isEmpty()) {
      // Electron doesn't allow memory that belongs to the library, so ask for a copy.
      const { start, samples: speech } = this.finder.front(false);
      this.finder.pop();
      const text = this.transcribe(this.withLead(start, speech)).trim();
      if (text) this.words.push(text);
      // One that was cut for being long goes on, unless a real pause follows.
      if (speech.length < LONG * RATE) over = true;
    }
    if (over && this.quiet) this.finish();
  }

  /** Drop a message that isn't over. */
  forget(): void {
    this.finder.reset();
    this.recent = new Float32Array(0);
    this.recentAt = this.usedTo = 0;
    this.words = [];
    this.finish();
  }

  private keep(samples: Float32Array): void {
    const extra = this.finder.isDetected() ? 0 : Math.max(this.recent.length - KEEP * RATE, 0);
    const kept = this.recent.subarray(extra);
    this.recent = new Float32Array(kept.length + samples.length);
    this.recent.set(kept);
    this.recent.set(samples, kept.length);
    this.recentAt += extra;
  }

  private withLead(start: number, speech: Float32Array): Float32Array {
    // Nothing is heard twice.
    const from = Math.max(start - LEAD * RATE, this.usedTo, this.recentAt);
    this.usedTo = start + speech.length;
    const lead = this.recent.subarray(from - this.recentAt, Math.max(start - this.recentAt, 0));
    const whole = new Float32Array(lead.length + speech.length);
    whole.set(lead);
    whole.set(speech, lead.length);
    return whole;
  }

  private finish(): void {
    const text = this.words.join(" ");
    this.words = [];
    this.quiet = 0;
    if (this.hearing || text) this.tell({ hearing: (this.hearing = false), ...(text && { text }) });
  }
}
