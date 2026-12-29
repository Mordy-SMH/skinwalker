import type { SentFile } from "../bridge.ts";
import { MOST_PICTURES, PICTURE_SIZE } from "../core/pictures.ts";
import { FILE_LENGTH, FILE_SIZE, kindOf, MOST_FILES, settle, START, type FileKind } from "../core/recognize.ts";
import { measure } from "./look.ts";

const $ = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const strip = $("#attached");
const pick = $<HTMLInputElement>("#pick-files");
const viewer = $<HTMLDialogElement>("#viewer");

/** The longest side that is sent. A model gets nothing from more. */
const SIDE = 2048;

/** A picture that waits to be sent, or was just sent. */
export interface Picture {
  bytes: Uint8Array;
  url: string;
}

/** What the chat shows of a file. */
export interface ShownFile {
  name: string;
  size: number;
  kind: FileKind;
  /** Where to play it from. */
  url: string;
}

/** Another file that waits to be sent. */
interface Waiting extends ShownFile {
  sent: SentFile;
}

/** Everything that goes with a message. */
export interface Taken {
  pictures: Picture[];
  files: Waiting[];
}

/** Drawn afresh, which also drops what a camera hides in a photo, such as the place. */
async function prepare(file: Blob): Promise<Picture> {
  const image = await createImageBitmap(file);
  const scale = Math.min(1, SIDE / Math.max(image.width, image.height));
  const canvas = new OffscreenCanvas(Math.max(1, Math.round(image.width * scale)), Math.max(1, Math.round(image.height * scale)));
  const context = canvas.getContext("2d")!;
  context.imageSmoothingQuality = "high";
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  image.close();
  // PNG keeps the text in a screenshot sharp. Photos get far too big in it.
  let made = file.type === "image/jpeg" ? null : await canvas.convertToBlob({ type: "image/png" });
  if (!made || made.size > PICTURE_SIZE / 4) {
    // JPEG has no transparency, and would make it black.
    context.globalCompositeOperation = "destination-over";
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    made = await canvas.convertToBlob({ type: "image/jpeg", quality: 0.9 });
  }
  return { bytes: new Uint8Array(await made.arrayBuffer()), url: URL.createObjectURL(made) };
}

/** Pictures in the chat. A click shows one large. */
export function showPictures(urls: string[]): HTMLElement {
  const made = document.createElement("div");
  made.className = "pictures";
  for (const url of urls) {
    const button = document.createElement("button");
    button.type = "button";
    button.ariaLabel = "Show the picture large";
    const image = document.createElement("img");
    image.alt = "Picture you sent";
    image.onerror = () => button.replaceWith("(This picture is gone.)");
    image.src = url;
    button.append(image);
    button.onclick = () => {
      viewer.querySelector("img")!.src = url;
      viewer.showModal();
    };
    made.append(button);
  }
  return made;
}

const sizeOf = (bytes: number): string =>
  bytes < 1000 ? `${bytes} bytes` : bytes < 1e6 ? `${Math.round(bytes / 1e3)} KB` : `${(bytes / 1e6).toFixed(1)} MB`;

/** A file's name, and what the character gets of it. */
function card({ name, size, kind }: ShownFile): HTMLElement {
  const made = document.createElement("div");
  made.className = "card";
  const title = document.createElement("b");
  title.textContent = title.title = name;
  const about = document.createElement("small");
  about.textContent = kind === "other" ? `${sizeOf(size)} · only the name can be read` : sizeOf(size);
  made.append(title, about);
  return made;
}

/** The other files of a message. Videos and sounds can be played. */
export function showFiles(files: ShownFile[]): HTMLElement {
  const made = document.createElement("div");
  made.className = "files";
  for (const file of files) {
    if (file.kind !== "video" && file.kind !== "sound") {
      made.append(card(file));
      continue;
    }
    const player = document.createElement(file.kind === "video" ? "video" : "audio");
    player.controls = true;
    player.preload = "metadata";
    player.ariaLabel = player.title = file.name;
    player.onerror = () => player.replaceWith(card(file));
    player.src = file.url;
    made.append(player);
  }
  return made;
}
viewer.onclick = () => viewer.close();

/** The files under the chat that go with the next message. They are picked, pasted or dropped. */
export class Attached {
  private pictures: Picture[] = [];
  private files: Waiting[] = [];
  /** Files that are still being read. */
  private reading: Promise<void> = Promise.resolve();
  private busy = 0;

  constructor(
    private readonly input: HTMLTextAreaElement,
    /** Whether a message can be written now. */
    open: () => boolean,
    private readonly report: (problem: string) => void,
  ) {
    $("#add-files").onclick = () => pick.click();
    pick.onchange = () => {
      this.add([...pick.files!]);
      // Or the same file couldn't be picked again.
      pick.value = "";
    };
    addEventListener("paste", (event) => {
      const files = [...(event.clipboardData?.files ?? [])];
      // Word and Excel copy a picture of the text along with it. There the text is meant.
      if (!files.length || !open() || event.clipboardData!.getData("text/plain")) return;
      event.preventDefault();
      this.add(files);
    });
    const dragging = (event: DragEvent) => !!event.dataTransfer?.types.includes("Files");
    addEventListener("dragover", (event) => {
      if (!dragging(event)) return;
      event.preventDefault();
      event.dataTransfer!.dropEffect = open() ? "copy" : "none";
      document.body.classList.toggle("dropping", open());
    });
    addEventListener("dragleave", (event) => {
      if (!event.relatedTarget) document.body.classList.remove("dropping");
    });
    addEventListener("drop", (event) => {
      document.body.classList.remove("dropping");
      if (!dragging(event)) return;
      event.preventDefault();
      if (open()) this.add([...event.dataTransfer!.files]);
    });
  }

  get empty(): boolean {
    return !this.pictures.length && !this.files.length && !this.busy;
  }

  /** Take everything for a message, once all of it has been read. */
  async take(): Promise<Taken> {
    await this.reading;
    const taken = { pictures: this.pictures, files: this.files };
    this.pictures = [];
    this.files = [];
    this.draw();
    return taken;
  }

  private add(files: File[]): void {
    if (!files.length) return;
    this.busy++;
    // One after another, so they stay in order.
    this.reading = this.reading.then(async () => {
      for (const file of files)
        try {
          if (!(await this.addPicture(file))) await this.addFile(file);
        } catch (error) {
          this.report((error as Error).message);
        }
      this.busy--;
      this.draw();
    });
    this.input.focus();
  }

  /** False if it isn't a picture that can be shown. Then it is a file like any other. */
  private async addPicture(file: File): Promise<boolean> {
    if (!file.type.startsWith("image/") || file.type === "image/svg+xml") return false;
    const picture = await prepare(file).catch(() => null);
    if (!picture) return false;
    if (this.pictures.length >= MOST_PICTURES) throw new Error(`A message can hold ${MOST_PICTURES} pictures at most.`);
    this.pictures.push(picture);
    return true;
  }

  private async addFile(file: File): Promise<void> {
    const { name, size } = file;
    if (this.files.length >= MOST_FILES) throw new Error(`A message can hold ${MOST_FILES} files at most, besides pictures.`);
    const start = await file
      .slice(0, START)
      .arrayBuffer()
      .catch(() => {
        throw new Error(`“${name}” can't be read. To add a folder, zip it first, or open it to your character under Access.`);
      });
    if (size > FILE_SIZE) throw new Error(`“${name}” is too big. A file can have ${FILE_SIZE / 1e6} MB at most.`);
    const first = kindOf(new Uint8Array(start));
    const url = URL.createObjectURL(file);
    const measured = first === "video" || first === "sound" ? await measure(url).catch(() => null) : null;
    if (measured && measured.seconds > FILE_LENGTH) throw new Error(`“${name}” is too long. A video or sound can last ${FILE_LENGTH / 60} minutes at most.`);
    this.files.push({ name, size, kind: settle(first, { size, ...measured }), url, sent: { file, ...measured } });
  }

  private draw(): void {
    strip.hidden = !this.pictures.length && !this.files.length;
    const remove = (name: string, url: string, work: () => void) => {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = "×";
      button.ariaLabel = `Remove ${name}`;
      button.onclick = () => {
        work();
        URL.revokeObjectURL(url);
        this.draw();
        this.input.focus();
      };
      return button;
    };
    const place = (...parts: HTMLElement[]) => {
      const made = document.createElement("div");
      made.append(...parts);
      return made;
    };
    strip.replaceChildren(
      ...this.pictures.map((one, i) => {
        const image = document.createElement("img");
        image.src = one.url;
        image.alt = `Picture ${i + 1}`;
        return place(image, remove(`picture ${i + 1}`, one.url, () => (this.pictures = this.pictures.filter((other) => other !== one))));
      }),
      ...this.files.map((one) => {
        const video = document.createElement("video");
        if (one.kind === "video") video.src = one.url;
        return place(one.kind === "video" ? video : card(one), remove(one.name, one.url, () => (this.files = this.files.filter((other) => other !== one))));
      }),
    );
  }
}
