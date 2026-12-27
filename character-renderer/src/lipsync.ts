import type { Weights } from "./pack";

/**
 * Estimates mouth shapes from speech as it plays.
 *
 * It listens to how loud the voice is and where its energy sits: open vowels are
 * strong around 700-1200 Hz, "ee" sounds higher, "oo" sounds lower. This needs no
 * transcript. A voice engine that reports visemes can drive `setVisemes` instead.
 */
export class LipSync {
  private readonly analyser: AnalyserNode;
  private readonly bins: Uint8Array<ArrayBuffer>;
  private loudest = 0.2;

  constructor(private readonly source: AudioNode) {
    this.analyser = source.context.createAnalyser();
    this.analyser.fftSize = 1024;
    this.analyser.smoothingTimeConstant = 0.5;
    this.bins = new Uint8Array(this.analyser.frequencyBinCount);
    source.connect(this.analyser);
  }

  read(): Weights {
    this.analyser.getByteFrequencyData(this.bins);
    const hz = this.source.context.sampleRate / this.analyser.fftSize;
    const band = (from: number, to: number): number => {
      const [a, b] = [Math.floor(from / hz), Math.ceil(to / hz)];
      let total = 0;
      for (let i = a; i < b; i++) total += this.bins[i] ?? 0;
      return total / ((b - a) * 255);
    };
    const visemes = visemesFromBands(
      { low: band(200, 500), mid: band(600, 1300), high: band(1800, 3200) },
      this.loudest,
    );
    this.loudest = Math.max(this.loudest * 0.999, visemes.level, 0.2);
    return visemes.weights;
  }

  dispose(): void {
    this.source.disconnect(this.analyser);
  }
}

export function visemesFromBands(
  { low, mid, high }: { low: number; mid: number; high: number },
  loudest: number,
): { level: number; weights: Weights } {
  const level = Math.max(low, mid, high);
  const open = Math.min(Math.max((level / loudest - 0.25) / 0.75, 0), 1);
  if (open === 0) return { level, weights: {} };
  const total = low + mid + high;
  const [l, m, h] = [low / total, mid / total, high / total];
  const shape: Weights = {
    aa: m * 1.6,
    ee: h * 1.4,
    ih: Math.min(h, l),
    oh: Math.min(m, l),
    ou: Math.max(l - m, 0) * 1.6,
  };
  const sum = Object.values(shape).reduce((a, b) => a + b, 0);
  return {
    level,
    weights: Object.fromEntries(Object.entries(shape).map(([k, v]) => [k, (v / sum) * open])),
  };
}
