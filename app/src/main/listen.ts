/**
 * The program that turns speech into text, apart from the app so that it never
 * holds it up. `ears.ts` starts it with the model's folder. It gets sounds, or
 * null to drop an unfinished message, and answers as `Answer` says.
 */
import { join } from "node:path";
import sherpa from "sherpa-onnx-node";
import { Listener, LONG, PAUSE, RATE } from "../core/listener.ts";
import type { Answer } from "./ears.ts";

const at = (file: string) => join(process.argv[2]!, file);
const answer = (message: Answer) => process.send!(message);

const recognizer = new sherpa.OfflineRecognizer({
  modelConfig: {
    transducer: { encoder: at("encoder.int8.onnx"), decoder: at("decoder.int8.onnx"), joiner: at("joiner.int8.onnx") },
    tokens: at("tokens.txt"),
    modelType: "nemo_transducer",
    numThreads: 4,
  },
});
const finder = new sherpa.Vad(
  {
    sileroVad: { model: at("silero_vad.onnx"), minSilenceDuration: PAUSE, maxSpeechDuration: LONG },
    sampleRate: RATE,
  },
  LONG * 3,
);

function transcribe(samples: Float32Array): string {
  // The model misses words that are very quiet.
  const peak = samples.reduce((most, sample) => Math.max(most, Math.abs(sample)), 0.01);
  const stream = recognizer.createStream();
  stream.acceptWaveform({ samples: samples.map((sample) => (sample / peak) * 0.8), sampleRate: RATE });
  recognizer.decode(stream);
  return recognizer.getResult(stream).text;
}

// The first time is slow, so get it out of the way.
transcribe(new Float32Array(RATE));
const listener = new Listener(finder, transcribe, answer);
process.on("message", (samples: Float32Array | null) => (samples ? listener.hear(samples) : listener.forget()));
process.on("disconnect", () => process.exit());
answer({ ready: true });
