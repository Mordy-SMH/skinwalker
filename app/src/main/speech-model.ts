import { createHash } from "node:crypto";
import { existsSync, mkdirSync, renameSync, rmSync } from "node:fs";
import { open } from "node:fs/promises";
import { join } from "node:path";

export interface ModelFile {
  name: string;
  url: string;
  bytes: number;
  sha256: string;
}

const PARAKEET =
  "https://huggingface.co/csukuangfj/sherpa-onnx-nemo-parakeet-tdt-0.6b-v2-int8/resolve/c71fb9dd741f3f98f5149db796c59affd29341f3";

/** NVIDIA's Parakeet v2 writes down English. Silero VAD notices when someone talks. */
export const SPEECH_MODEL: ModelFile[] = [
  {
    name: "encoder.int8.onnx",
    url: `${PARAKEET}/encoder.int8.onnx`,
    bytes: 652_282_309,
    sha256: "928beda4b0aeebed5f577a60d7047a798228073fc3d32782ed3e7526f5760353",
  },
  {
    name: "decoder.int8.onnx",
    url: `${PARAKEET}/decoder.int8.onnx`,
    bytes: 7_257_753,
    sha256: "4d097bae3bac5c96018d5293ba39f1b657296102b142affda40378f38b020f41",
  },
  {
    name: "joiner.int8.onnx",
    url: `${PARAKEET}/joiner.int8.onnx`,
    bytes: 1_739_080,
    sha256: "77a29f3e5ac7d37074e0af465391b80f314015d5b97f0f90c6c7767f1d56f428",
  },
  {
    name: "tokens.txt",
    url: `${PARAKEET}/tokens.txt`,
    bytes: 9_384,
    sha256: "ec182b70dd42113aff6c5372c75cac58c952443eb22322f57bbd7f53977d497d",
  },
  {
    name: "silero_vad.onnx",
    url: "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/silero_vad.onnx",
    bytes: 643_854,
    sha256: "9e2449e1087496d8d4caba907f23e0bd3f78d91fa552479bb9c23ac09cbb1fd6",
  },
];

export type Fetch = (url: string, options: { signal: AbortSignal }) => Promise<Response>;

/** Whether every file is there. A file gets its name only once it is complete and checked. */
export const isComplete = (folder: string, files: ModelFile[]): boolean =>
  files.every(({ name }) => existsSync(join(folder, name)));

/** Get the files that aren't there yet. */
export async function download(
  folder: string,
  files: ModelFile[],
  fetch: Fetch,
  signal: AbortSignal,
  progress: (percent: number) => void,
): Promise<void> {
  mkdirSync(folder, { recursive: true });
  const missing = files.filter(({ name }) => !existsSync(join(folder, name)));
  const total = missing.reduce((sum, { bytes }) => sum + bytes, 0);
  let done = 0;
  for (const { name, url, sha256 } of missing) {
    const response = await fetch(url, { signal });
    if (!response.ok || !response.body) throw new Error(`${new URL(url).host} answered ${response.status}.`);
    const part = join(folder, `${name}.part`);
    const hash = createHash("sha256");
    const file = await open(part, "w");
    try {
      for await (const chunk of response.body) {
        signal.throwIfAborted();
        hash.update(chunk);
        await file.writeFile(chunk);
        progress(Math.floor(((done += chunk.length) / total) * 100));
      }
    } catch (error) {
      await file.close();
      rmSync(part, { force: true });
      throw error;
    }
    await file.close();
    if (hash.digest("hex") !== sha256) {
      rmSync(part);
      throw new Error(`${name} isn't the file it should be.`);
    }
    renameSync(part, join(folder, name));
  }
}
