import type { Animations, Choices, Moment, State } from "../core/animations.ts";

/** The part of CharacterView that moves the body. */
export interface Mover {
  readonly clips: string[];
  play(name: string, options: { loop: boolean; fade: number }): Promise<void>;
  stop(fade?: number): void;
}

/** "quiet" follows by itself when idle lasts. */
export type Activity = Exclude<State, "quiet">;

const QUIET_AFTER = 180;
const FADE = 0.4;

/**
 * Turns triggers into movement: a loop for the state the character is in, with
 * short animations on top. Which animation goes with what is up to the
 * character's own profile. A trigger it doesn't mention does nothing.
 */
export class Body {
  private activity: Activity = "idle";
  private idleFor = 0;
  /** The state whose loop is showing, or null if none is. */
  private showing: State | null = null;
  private once = "";
  private playing = 0;
  private plays = 0;
  private readonly last = new Map<Choices, string | null>();

  constructor(
    private readonly mover: Mover,
    private readonly animations: Animations,
    private readonly random: () => number = Math.random,
  ) {}

  /** Call often, with what the character is doing now. */
  update(activity: Activity, seconds: number): void {
    this.idleFor = activity === "idle" ? this.idleFor + seconds : 0;
    this.activity = activity;
    if (!this.playing) this.follow();
  }

  /** Something happened. A detail, such as the region of a touch, is tried before the moment itself. */
  moment(name: Moment, detail?: string): void {
    const { moments } = this.animations;
    this.idleFor = 0;
    this.playOnce((detail && moments[`${name}:${detail}`]) || moments[name]);
  }

  /** The brain chose to move. */
  gesture(name: string): void {
    this.playOnce(this.animations.gestures[name]);
  }

  private playOnce(choices: Choices | undefined): void {
    const clip = this.pick(choices);
    if (!clip || (this.playing && this.once === clip)) return;
    this.idleFor = 0;
    const turn = (this.playing = ++this.plays);
    this.once = clip;
    this.showing = null;
    void this.mover.play(clip, { loop: false, fade: FADE }).then(() => {
      // A newer one may have taken over.
      if (this.playing === turn) this.playing = 0;
    });
  }

  private follow(): void {
    const { states } = this.animations;
    const wanted: State[] = this.idleFor > QUIET_AFTER ? ["quiet", "idle"] : [this.activity, "idle"];
    const state = wanted.find((name) => this.has(states[name])) ?? null;
    if (state === this.showing && (state || !this.once)) return;
    this.showing = state;
    this.once = "";
    const clip = state && this.pick(states[state]);
    if (clip) void this.mover.play(clip, { loop: true, fade: FADE });
    else this.mover.stop(FADE);
  }

  private has(choices: Choices | undefined): boolean {
    return !!choices?.some((one) => one !== null && this.mover.clips.includes(one));
  }

  /** One of the choices the pack really has, and not the same one twice in a row if there are others. */
  private pick(choices: Choices | undefined): string | null {
    if (!choices) return null;
    const there = choices.filter((one) => one === null || this.mover.clips.includes(one));
    const fresh = there.filter((one) => one === null || one !== this.last.get(choices));
    const from = fresh.length ? fresh : there;
    const picked = from[Math.floor(this.random() * from.length)] ?? null;
    this.last.set(choices, picked);
    return picked;
  }
}
