const main = document.querySelector<HTMLElement>("main")!;
const close: (() => void)[] = [];

/** A screen that covers everything else, and the button that opens and closes it. */
export function panel(button: HTMLButtonElement, screen: HTMLElement): () => void {
  const label = button.textContent;
  const show = (open: boolean) => {
    screen.hidden = !open;
    screen.scrollTop = 0;
    button.textContent = open ? "Back to chat" : label;
    button.setAttribute("aria-expanded", String(open));
    // What is covered must not take clicks or the keyboard.
    main.inert = open;
  };
  const toggle = () => {
    const open = screen.hidden;
    for (const one of close) one();
    if (open) show(true);
  };
  close.push(() => !screen.hidden && show(false));
  button.onclick = toggle;
  return toggle;
}

addEventListener("keydown", (event) => {
  if (event.key === "Escape") for (const one of close) one();
});
