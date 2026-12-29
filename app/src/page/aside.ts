import type { DesktopBridge } from "../bridge.ts";
import type { Point } from "../core/spot.ts";

/** How long the words stay after the last of them, in milliseconds. */
const STAY = 120_000;

/** The words beside the character on the desktop, when they speak up and the chat isn't there to read. */
export function showAside(desktop: DesktopBridge) {
  const box = document.querySelector<HTMLElement>("#aside")!;
  const words = box.querySelector("p")!;
  const button = (name: string) => box.querySelector<HTMLButtonElement>(`#${name}`)!;
  let open = false;
  let leave: ReturnType<typeof setTimeout> | undefined;
  const close = () => {
    open = false;
    box.hidden = true;
    clearTimeout(leave);
  };
  desktop.onAside((aside) => {
    close();
    if (!aside) return;
    open = true;
    words.textContent = "";
    button("done").hidden = aside.todos !== 1;
    button("later").hidden = !aside.todos;
  });
  box.onclick = (event) => {
    const { id } = event.target as HTMLElement;
    close();
    if (id === "done" || id === "later") desktop.answer(id);
    else if (id !== "close") desktop.openChat();
  };
  return {
    add(more: string): void {
      if (!open) return;
      words.textContent += more;
      box.hidden = !words.textContent!.trim();
      clearTimeout(leave);
      leave = setTimeout(close, STAY);
    },
    /** Whether the mouse is on it. */
    isAt({ x, y }: Point): boolean {
      if (box.hidden) return false;
      const { left, right, top, bottom } = box.getBoundingClientRect();
      return x >= left && x <= right && y >= top && y <= bottom;
    },
  };
}
