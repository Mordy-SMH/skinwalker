import type { Look, Seen } from "../core/files.ts";
import pdfWorker from "pdfjs-dist/build/pdf.worker.min.mjs?url";

const { skinwalker } = window;
/** Samples a second. Enough for speech, and all that a model needs. */
const RATE = 16_000;

/** Drawing in the page's own memory, because every picture is read back at once. */
function canvasFor(width: number, height: number, side: number) {
  const scale = Math.min(1, side / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  // Not toBlob: that waits until the page has nothing to do, and the character always moves.
  return { canvas, context: canvas.getContext("2d", { willReadFrequently: true })!, jpeg: () => canvas.toDataURL("image/jpeg", 0.85) };
}

const once = (media: HTMLMediaElement, event: string): Promise<void> =>
  new Promise((resolve, reject) => {
    media.addEventListener(event, () => resolve(), { once: true });
    media.addEventListener("error", () => reject(new Error("It can't be played here.")), { once: true });
  });

async function open(url: string): Promise<HTMLVideoElement> {
  const video = document.createElement("video");
  video.muted = true;
  video.preload = "auto";
  const loaded = once(video, "loadeddata");
  video.src = url;
  await loaded;
  // A recording made in a browser doesn't say how long it is until its end was seen.
  if (video.duration === Infinity) {
    const found = once(video, "seeked");
    video.currentTime = 1e7;
    await found;
  }
  return video;
}

function close(video: HTMLVideoElement): void {
  video.removeAttribute("src");
  video.load();
}

/** How long and large a video or sound is. Fails if it can't be played. */
export async function measure(url: string): Promise<{ seconds: number; width: number; height: number }> {
  const video = await open(url);
  // The end of a recording without a length is where the search for it stopped.
  const seconds = Number.isFinite(video.duration) ? video.duration : video.currentTime;
  const { videoWidth: width, videoHeight: height } = video;
  close(video);
  return { seconds, width, height };
}

async function framesOf(url: string, times: number[], side: number): Promise<string[]> {
  if (!times.length) return [];
  const video = await open(url);
  try {
    const { canvas, context, jpeg } = canvasFor(video.videoWidth, video.videoHeight, side);
    const frames: string[] = [];
    for (const time of times) {
      const there = once(video, "seeked");
      video.currentTime = time;
      await there;
      context.drawImage(video, 0, 0, canvas.width, canvas.height);
      frames.push(jpeg());
    }
    return frames;
  } finally {
    close(video);
  }
}

/** The sound of the file looked at last, since the next look is often at the same one. */
let last: { url: string; sound: Promise<Int16Array | null> } | null = null;

async function soundOf(url: string): Promise<Int16Array | null> {
  const file = await (await fetch(url)).arrayBuffer();
  // This fails when there is no sound.
  const decoded = await new OfflineAudioContext(1, 1, RATE).decodeAudioData(file).catch(() => null);
  if (!decoded?.length) return null;
  const channels = Array.from({ length: decoded.numberOfChannels }, (_, i) => decoded.getChannelData(i));
  return Int16Array.from({ length: decoded.length }, (_, i) => {
    const sum = channels.reduce((all, channel) => all + channel[i]!, 0);
    return Math.max(-1, Math.min(1, sum / channels.length)) * 32767;
  });
}

async function wav(samples: Int16Array): Promise<string> {
  const head = new DataView(new ArrayBuffer(44));
  const word = (at: number, text: string) => [...text].forEach((one, i) => head.setUint8(at + i, one.charCodeAt(0)));
  word(0, "RIFF");
  head.setUint32(4, 36 + samples.byteLength, true);
  word(8, "WAVEfmt ");
  head.setUint32(16, 16, true);
  head.setUint16(20, 1, true);
  head.setUint16(22, 1, true);
  head.setUint32(24, RATE, true);
  head.setUint32(28, RATE * 2, true);
  head.setUint16(32, 2, true);
  head.setUint16(34, 16, true);
  word(36, "data");
  head.setUint32(40, samples.byteLength, true);
  const reader = new FileReader();
  const read = new Promise((resolve) => (reader.onload = resolve));
  reader.readAsDataURL(new Blob([head, new Int16Array(samples)], { type: "audio/wav" }));
  await read;
  return reader.result as string;
}

async function pagesOf(url: string, from: number, most: number, side: number): Promise<Seen> {
  const pdfjs = await import("pdfjs-dist");
  pdfjs.GlobalWorkerOptions.workerSrc = pdfWorker;
  const data = new Uint8Array(await (await fetch(url)).arrayBuffer());
  const extra = (name: string) => new URL(`/pdfjs/${name}/`, location.href).href;
  const loading = pdfjs.getDocument({ data, cMapUrl: extra("cmaps"), standardFontDataUrl: extra("standard_fonts"), wasmUrl: extra("wasm"), iccUrl: extra("iccs") });
  try {
    const pdf = await loading.promise.catch((error: Error) => {
      throw new Error(error.name === "PasswordException" ? "It needs a password." : "The PDF is damaged.");
    });
    const seen = { images: [] as string[], texts: [] as string[], pages: pdf.numPages };
    for (let number = from; number < from + most && number <= pdf.numPages; number++) {
      const page = await pdf.getPage(number);
      const size = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: side / Math.max(size.width, size.height) });
      const { canvas, jpeg } = canvasFor(viewport.width, viewport.height, side);
      // "print" doesn't wait for the screen, which stands still while the window is hidden.
      await page.render({ canvas, viewport, intent: "print", background: "#fff" }).promise;
      seen.images.push(jpeg());
      const { items } = await page.getTextContent();
      seen.texts.push(items.map((item) => ("str" in item ? item.str + (item.hasEOL ? "\n" : "") : "")).join(""));
    }
    return seen;
  } finally {
    await loading.destroy();
  }
}

async function look(wanted: Look): Promise<Seen> {
  const url = `/files/${wanted.file}`;
  if (wanted.what === "pdf") return pagesOf(url, wanted.from, wanted.most, wanted.side);
  const { times, side, sound } = wanted;
  const images = await framesOf(url, times, side);
  if (!sound) return { images };
  if (last?.url !== url) last = { url, sound: soundOf(url) };
  const samples = (await last.sound)?.subarray(Math.floor(sound.from * RATE), Math.floor(sound.to * RATE));
  return { images, ...(samples?.length && { sound: await wav(samples) }) };
}

skinwalker.onLook(({ id, look: wanted }) => {
  void look(wanted)
    .catch((error: Error) => error.message)
    .then((seen) => skinwalker.looked(id, seen));
});
