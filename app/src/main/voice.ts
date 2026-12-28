import { spawn, type ChildProcess } from "node:child_process";
import { closeSync, existsSync, openSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import type { Sound } from "../core/narrator.ts";

export interface VoiceStatus {
  state: "off" | "starting" | "on";
  /** What the user has to know, in words. */
  problem?: string;
}

interface Options {
  /** Where voice.py is, with everything that voice/setup.mjs installs. */
  folder: string;
  /** The character's folder, which holds a sample of their voice. */
  character: string;
  name: string;
  /** Gets everything the program prints that isn't an answer. */
  log: string;
  changed(status: VoiceStatus): void;
}

/** A character's voice: OmniVoice in a program of its own, which runs only while the voice is on. */
export class Voice {
  status: VoiceStatus = { state: "off" };
  private child: ChildProcess | null = null;
  private lastId = 0;
  private readonly waiting = new Map<number, (sound: Sound | null) => void>();

  constructor(private readonly options: Options) {}

  /** What is missing before there can be a voice, in words. */
  get missing(): string | undefined {
    const { folder, character, name } = this.options;
    if (!["voice.wav", "voice.txt"].every((file) => existsSync(join(character, file))))
      return `${name} has no voice yet. Put a voice.wav and voice.txt in ${character}.`;
    if (!existsSync(this.python) || !existsSync(join(folder, "model", "model.safetensors")))
      return "The voice isn't installed yet. Quit the app, run npm run setup-voice in its folder, then start it again.";
    return undefined;
  }

  turn(on: boolean): void {
    if (on === !!this.child) return;
    if (!on) return this.stopped();
    if (this.missing) return this.change({ state: "off", problem: this.missing });
    const { folder, character, log } = this.options;
    const errors = openSync(log, "w");
    const child = spawn(this.python, ["-I", join(folder, "voice.py"), "serve", character], {
      stdio: ["pipe", "pipe", errors],
      windowsHide: true,
    });
    closeSync(errors);
    this.child = child;
    child.stdin!.on("error", () => {});
    const ended = (reason: string) => this.child === child && this.stopped(`The voice stopped. ${reason}`);
    child.on("error", (error) => ended(error.message));
    child.on("exit", () => ended(`${log} may say why.`));
    createInterface({ input: child.stdout! }).on("line", (line) => this.child === child && this.receive(JSON.parse(line)));
    this.change({ state: "starting" });
  }

  /** Resolves to null if it can't be said. */
  speak(text: string): Promise<Sound | null> {
    if (this.status.state !== "on") return Promise.resolve(null);
    const id = ++this.lastId;
    return new Promise((resolve) => {
      this.waiting.set(id, resolve);
      this.child!.stdin!.write(`${JSON.stringify({ id, text })}\n`);
    });
  }

  /** Stop for good, and tell nobody: the app is quitting. */
  close(): void {
    this.child?.kill();
    this.child = null;
  }

  private get python(): string {
    const [bin, program] = process.platform === "win32" ? ["Scripts", "python.exe"] : ["bin", "python"];
    return join(this.options.folder, ".venv", bin!, program!);
  }

  private receive(message: { ready?: true; id?: number; error?: string; rate?: number; samples?: string }): void {
    const { ready, id, error, rate, samples } = message;
    if (ready) return this.change({ state: "on" });
    if (id === undefined) return this.stopped(`The voice couldn't start. ${error}`);
    // Uint8Array.from gives the samples memory of their own, where a Buffer can share it.
    this.waiting.get(id)?.(samples ? { rate: rate!, samples: Uint8Array.from(Buffer.from(samples, "base64")).buffer } : null);
    this.waiting.delete(id);
    if (error) this.change({ state: "on", problem: `A line had to go without a voice. ${error}` });
  }

  private stopped(problem?: string): void {
    const { child } = this;
    this.child = null;
    child?.kill();
    for (const resolve of this.waiting.values()) resolve(null);
    this.waiting.clear();
    this.change({ state: "off", ...(problem && { problem }) });
  }

  private change(status: VoiceStatus): void {
    this.status = status;
    this.options.changed(status);
  }
}
