import { RATE } from "../core/listener.ts";
import type { EarsStatus } from "../main/ears.ts";
import tap from "./tap.ts?worker&url";

const { skinwalker } = window;
const button = document.querySelector<HTMLButtonElement>("#microphone")!;
const line = document.querySelector<HTMLElement>("#listening")!;
/** Milliseconds the character's last word can still be in the room. */
const ECHO = 300;

interface Options {
  name: string;
  /** Whether the character is thinking or talking. They don't listen then, or they would hear themselves. */
  busy(): boolean;
  /** The user said this, and paused. */
  said(text: string): void;
  report(problem: string): void;
}

/** The microphone button and the line that says what it is doing. */
export class Microphone {
  /** Whether the user is saying something. */
  hearing = false;
  private status: EarsStatus = { state: "off" };
  private stop: (() => void) | null = null;
  private busyAt = -Infinity;

  constructor(status: EarsStatus, private readonly options: Options) {
    button.onclick = () => void skinwalker.useMicrophone(this.status.state === "off");
    skinwalker.onMicrophone((changed) => this.follow(changed));
    skinwalker.onHeard(({ hearing, text }) => {
      this.hearing = hearing;
      if (text) options.said(text);
    });
    this.follow(status);
  }

  /** Bring the line up to date. */
  update(): void {
    const text = this.describe();
    if (line.textContent !== text) line.textContent = text;
    line.hidden = !text;
    button.classList.toggle("hearing", this.hearing);
  }

  private describe(): string {
    const { state, percent } = this.status;
    if (state === "off") return "";
    if (state === "downloading") return `Getting the speech model. This happens once. ${percent}%`;
    if (state === "starting" || !this.stop) return "Starting the microphone…";
    if (this.options.busy()) return `Waiting for ${this.options.name} to finish`;
    return this.hearing ? "Hearing you. Pause to send" : "Listening";
  }

  private follow(status: EarsStatus): void {
    const was = this.status.state;
    this.status = status;
    button.ariaPressed = String(status.state !== "off");
    if (status.problem) this.options.report(status.problem);
    if (status.state === was) return;
    this.stop?.();
    this.stop = null;
    this.hearing = false;
    if (status.state === "on") void this.listen();
  }

  private async listen(): Promise<void> {
    const { status } = this;
    const context = new AudioContext({ sampleRate: RATE });
    let stream: MediaStream | null = null;
    const stop = () => {
      stream?.getTracks().forEach((track) => track.stop());
      void context.close();
    };
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
      await context.audioWorklet.addModule(tap);
    } catch (error) {
      stop();
      if (this.status === status) this.fail(explain(error as Error));
      return;
    }
    // It may have been turned off in the meantime.
    if (this.status !== status) return stop();
    const node = new AudioWorkletNode(context, "tap", { numberOfOutputs: 0 });
    node.port.onmessage = ({ data }: MessageEvent<Float32Array>) => this.pass(data);
    context.createMediaStreamSource(stream).connect(node);
    stream.getAudioTracks()[0]!.onended = () => this.fail("The microphone was disconnected.");
    this.stop = stop;
  }

  private pass(samples: Float32Array): void {
    const now = performance.now();
    const wasBusy = now - this.busyAt < ECHO;
    if (this.options.busy()) {
      this.busyAt = now;
      if (!wasBusy) skinwalker.hear(null);
    } else if (!wasBusy) skinwalker.hear(samples);
  }

  private fail(problem: string): void {
    this.options.report(problem);
    void skinwalker.useMicrophone(false);
  }
}

function explain({ name, message }: Error): string {
  if (name === "NotFoundError") return "There is no microphone. Connect one and try again.";
  if (name === "NotAllowedError")
    return "Windows doesn't let the app use the microphone. In Settings > Privacy & security > Microphone, allow desktop apps, then try again.";
  if (name === "NotReadableError") return "The microphone can't be used. Another app may be holding on to it.";
  return `The microphone didn't start. ${message}`;
}
