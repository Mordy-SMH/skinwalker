/** Passes on what the microphone hears, a tenth of a second at a time. Runs on the browser's audio thread. */
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
}
declare function registerProcessor(name: string, processor: typeof AudioWorkletProcessor): void;

registerProcessor(
  "tap",
  class extends AudioWorkletProcessor {
    private samples = new Float32Array(1600);
    private filled = 0;

    process([input]: Float32Array[][]): boolean {
      for (const sample of input?.[0] ?? []) {
        this.samples[this.filled++] = sample;
        if (this.filled < this.samples.length) continue;
        this.port.postMessage(this.samples);
        this.filled = 0;
      }
      return true;
    }
  },
);

export {};
