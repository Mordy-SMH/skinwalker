import type { Expression, Profile, Weights } from "./pack";

/** Move towards a target at a rate that doesn't depend on the frame rate. */
export const approach = (from: number, to: number, speed: number, dt: number): number =>
  to + (from - to) * Math.exp(-speed * dt);

const isExpression = (value: Expression | Weights): value is Expression =>
  typeof (value as Expression).morphs === "object";

/** Blends expression, mouth and blink into one set of shape key weights. */
export class Face {
  /** Shape key weights to apply this frame. */
  readonly weights = new Map<string, number>();
  autoBlink = true;

  private readonly shown = new Map<string, number>();
  private expressionTarget: Weights = {};
  private allowBlink = true;
  private speed = 10;
  private mouthTarget: Weights = {};
  private readonly mouth = new Map<string, number>();
  private nextBlink = 2;
  private blinkTime = -1;

  constructor(
    private readonly profile: Profile,
    private readonly random: () => number = Math.random,
  ) {}

  get expressions(): string[] {
    return Object.keys(this.profile.expressions);
  }

  /** `seconds` is roughly how long the change takes. */
  setExpression(name: string, intensity = 1, seconds = 0.3): void {
    const found = this.profile.expressions[name];
    if (!found)
      throw new Error(`Unknown expression "${name}". Try: ${this.expressions.join(", ")}`);
    const expression: Expression = isExpression(found) ? found : { morphs: found };
    this.expressionTarget = scale(expression.morphs, intensity);
    this.allowBlink = expression.blink ?? true;
    this.speed = 3 / Math.max(seconds, 1e-3);
  }

  /** Set the mouth from viseme weights, such as `{ aa: 0.8 }`. `{}` closes it. */
  setVisemes(visemes: Weights): void {
    const target: Weights = {};
    for (const [viseme, amount] of Object.entries(visemes))
      for (const [morph, weight] of Object.entries(this.profile.visemes?.[viseme] ?? {}))
        target[morph] = (target[morph] ?? 0) + weight * amount;
    this.mouthTarget = target;
  }

  blink(): void {
    this.blinkTime = 0;
  }

  update(dt: number): void {
    ease(this.shown, this.expressionTarget, this.speed, dt);
    ease(this.mouth, this.mouthTarget, 22, dt);

    let open = 0;
    for (const value of this.mouth.values()) open = Math.max(open, value);
    const quiet = 1 - Math.min(open * 1.5, 1);
    const prefixes = this.profile.mouthMorphs ?? [];

    this.weights.clear();
    for (const [morph, value] of this.shown)
      this.add(morph, prefixes.some((p) => morph.startsWith(p)) ? value * quiet : value);
    for (const [morph, value] of this.mouth) this.add(morph, value);

    const closed = this.updateBlink(dt);
    if (closed > 0)
      for (const [morph, weight] of Object.entries(this.profile.blink ?? {}))
        this.add(morph, weight * closed);
  }

  private updateBlink(dt: number): number {
    if (this.blinkTime < 0 && this.autoBlink && this.allowBlink) {
      this.nextBlink -= dt;
      if (this.nextBlink <= 0) {
        this.blinkTime = 0;
        // Now and then people blink twice in a row.
        this.nextBlink = this.random() < 0.15 ? 0.25 : 2 + this.random() * 4;
      }
    }
    if (this.blinkTime < 0) return 0;
    this.blinkTime += dt;
    const [close, hold, open] = [0.07, 0.04, 0.13];
    const t = this.blinkTime;
    if (t < close) return t / close;
    if (t < close + hold) return 1;
    if (t < close + hold + open) return 1 - (t - close - hold) / open;
    this.blinkTime = -1;
    return 0;
  }

  private add(morph: string, value: number): void {
    this.weights.set(morph, Math.min((this.weights.get(morph) ?? 0) + value, 1));
  }
}

const scale = (weights: Weights, by: number): Weights =>
  Object.fromEntries(Object.entries(weights).map(([k, v]) => [k, v * by]));

function ease(current: Map<string, number>, target: Weights, speed: number, dt: number): void {
  for (const morph of new Set([...current.keys(), ...Object.keys(target)])) {
    const goal = target[morph] ?? 0;
    const value = approach(current.get(morph) ?? 0, goal, speed, dt);
    if (goal === 0 && value < 1e-3) current.delete(morph);
    else current.set(morph, value);
  }
}
