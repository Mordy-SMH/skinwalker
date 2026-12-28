import type { CharacterView } from "../../../character-renderer/src";
import type { Speaker } from "./speech.ts";

/** Plays sounds with the character's mouth moving along. */
export function voiceOf(view: CharacterView): Speaker["play"] {
  let context: AudioContext | null = null;
  return ({ rate, samples }, ended) => {
    context ??= new AudioContext();
    const { currentTime: began } = context;
    const wave = Float32Array.from(new Int16Array(samples), (sample) => sample / 32768);
    const buffer = context.createBuffer(1, wave.length, rate);
    buffer.copyToChannel(wave, 0);
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.connect(context.destination);
    view.setVoice(source);
    source.onended = () => {
      view.setVoice(null);
      ended();
    };
    source.start();
    return {
      progress: () => Math.min((context!.currentTime - began) / buffer.duration, 1),
      stop() {
        source.onended = null;
        source.stop();
        view.setVoice(null);
      },
    };
  };
}
