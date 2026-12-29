import { fork, type ChildProcess } from "node:child_process";
import { closeSync, openSync } from "node:fs";
import type { Heard } from "../core/listener.ts";
import { download, isComplete, type Fetch, type ModelFile } from "./speech-model.ts";

export interface EarsStatus {
  state: "off" | "downloading" | "starting" | "on";
  /** How much of the download is done. */
  percent?: number;
  /** What the user has to know, in words. */
  problem?: string;
}

/** What `listen.ts` says. */
export type Answer = { ready: true } | Heard;

interface Options {
  /** `listen.ts`, once built. */
  program: string;
  /** Where the speech model is, or will be. */
  folder: string;
  files: ModelFile[];
  fetch: Fetch;
  /** Gets everything the program prints. */
  log: string;
  changed(status: EarsStatus): void;
  heard(heard: Heard): void;
}

/** Turns the user's speech into text on this PC, in a program of its own that runs only while the microphone is on. */
export class Ears {
  status: EarsStatus = { state: "off" };
  /** What is going on, from turning on to turning off. */
  private turnedOn: AbortController | null = null;
  private child: ChildProcess | null = null;

  constructor(private readonly options: Options) {}

  /** Gets the model first, if it isn't there yet. */
  async turn(on: boolean): Promise<void> {
    if (on === !!this.turnedOn) return;
    if (!on) return this.stopped();
    const { folder, files, fetch } = this.options;
    const { signal } = (this.turnedOn = new AbortController());
    if (!isComplete(folder, files)) {
      this.change({ state: "downloading", percent: 0 });
      const progress = (percent: number) => {
        if (!signal.aborted && percent !== this.status.percent) this.change({ state: "downloading", percent });
      };
      try {
        await download(folder, files, fetch, signal, progress);
      } catch (error) {
        if (!signal.aborted) this.stopped(`The speech model didn't download. ${(error as Error).message}`);
        return;
      }
      if (signal.aborted) return;
    }
    this.start();
  }

  /** Sound from the microphone, or null to drop a message that isn't over. */
  hear(samples: Float32Array | null): void {
    if (this.status.state === "on" && this.child?.connected) this.child.send(samples as unknown as object);
  }

  /** Stop for good, and tell nobody: the app is quitting. */
  close(): void {
    this.turnedOn?.abort();
    this.turnedOn = null;
    this.child?.kill();
    this.child = null;
  }

  private start(): void {
    const { program, folder, log, heard } = this.options;
    const output = openSync(log, "w");
    const child = fork(program, [folder], { serialization: "advanced", stdio: ["ignore", output, output, "ipc"] });
    closeSync(output);
    this.child = child;
    const ended = (reason: string) => this.child === child && this.stopped(`The microphone stopped. ${reason}`);
    child.on("error", (error) => ended(error.message));
    child.on("exit", () => ended(`${log} may say why.`));
    child.on("message", (answer: Answer) => {
      if (this.child !== child) return;
      if ("ready" in answer) this.change({ state: "on" });
      else heard(answer);
    });
    this.change({ state: "starting" });
  }

  private stopped(problem?: string): void {
    this.close();
    this.change({ state: "off", ...(problem && { problem }) });
  }

  private change(status: EarsStatus): void {
    this.status = status;
    this.options.changed(status);
  }
}
