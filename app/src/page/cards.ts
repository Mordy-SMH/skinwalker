/** Pieces that the screens over the chat are made of. */
export function element(tag: string, className: string, text: string): HTMLElement {
  const made = document.createElement(tag);
  made.className = className;
  // Always as text: a model wrote most of this.
  made.textContent = text;
  return made;
}

export function act(label: string, className: string, work: () => Promise<string | null>): HTMLElement {
  const made = element("button", className, label) as HTMLButtonElement;
  made.type = "button";
  made.onclick = async () => {
    made.disabled = true;
    const problem = await work();
    if (problem) made.closest("article, section")?.append(element("p", "warning", problem));
    made.disabled = false;
  };
  return made;
}

export function row(...buttons: HTMLElement[]): HTMLElement {
  const made = element("div", "buttons", "");
  made.append(...buttons);
  return made;
}
