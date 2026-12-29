import { MOST_PICTURES, PICTURE_SIZE } from "../core/pictures.ts";

const $ = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const strip = $("#attached");
const pick = $<HTMLInputElement>("#pick-pictures");
const viewer = $<HTMLDialogElement>("#viewer");

/** The longest side that is sent. A model gets nothing from more. */
const SIDE = 2048;

/** A picture that waits to be sent, or was just sent. */
export interface Picture {
  bytes: Uint8Array;
  url: string;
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
viewer.onclick = () => viewer.close();

/** The pictures under the chat that go with the next message. They are picked, pasted or dropped. */
export class Attached {
  private pictures: Picture[] = [];
  /** Pictures that are still being read. */
  private reading: Promise<void> = Promise.resolve();
  private busy = 0;

  constructor(
    private readonly input: HTMLTextAreaElement,
    /** Whether a message can be written now. */
    open: () => boolean,
    private readonly report: (problem: string) => void,
  ) {
    $("#add-pictures").onclick = () => pick.click();
    pick.onchange = () => {
      this.add([...pick.files!]);
      // Or the same picture couldn't be picked again.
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
    return !this.pictures.length && !this.busy;
  }

  /** Take the pictures for a message, once all of them have been read. */
  async take(): Promise<Picture[]> {
    await this.reading;
    const taken = this.pictures;
    this.pictures = [];
    this.draw();
    return taken;
  }

  private add(files: File[]): void {
    if (!files.length) return;
    this.busy++;
    // One after another, so they stay in order.
    this.reading = this.reading.then(async () => {
      for (const file of files) {
        if (this.pictures.length >= MOST_PICTURES) {
          this.report(`A message can hold ${MOST_PICTURES} pictures at most.`);
          break;
        }
        try {
          this.pictures.push(await prepare(file));
        } catch {
          this.report(`“${file.name}” isn't a picture this app can read. PNG, JPEG, WebP, GIF, BMP and AVIF work.`);
        }
      }
      this.busy--;
      this.draw();
    });
    this.input.focus();
  }

  private draw(): void {
    strip.hidden = !this.pictures.length;
    strip.replaceChildren(
      ...this.pictures.map((picture, i) => {
        const made = document.createElement("div");
        const image = document.createElement("img");
        image.src = picture.url;
        image.alt = `Picture ${i + 1}`;
        const remove = document.createElement("button");
        remove.type = "button";
        remove.textContent = "×";
        remove.ariaLabel = `Remove picture ${i + 1}`;
        remove.onclick = () => {
          this.pictures = this.pictures.filter((one) => one !== picture);
          URL.revokeObjectURL(picture.url);
          this.draw();
          this.input.focus();
        };
        made.append(image, remove);
        return made;
      }),
    );
  }
}
