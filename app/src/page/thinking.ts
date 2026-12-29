import type { Step, Thinking, Thought } from "../core/thinking.ts";
import { Markdown } from "./markdown.ts";

function make(tag: string, className: string, text = ""): HTMLElement {
  const element = document.createElement(tag);
  element.className = className;
  element.textContent = text;
  return element;
}

/** What they are busy with: the last step or heading, once it is there in full. */
function latest(parts: Thought[]): string {
  const headings = parts.flatMap((part) => (part.type === "step" ? part.name : (part.text.match(/^\s*\*\*[^*\n]+\*\*/gm) ?? [])));
  return headings.at(-1)?.replaceAll("*", "").trim() ?? "";
}

const time = (seconds: number): string => {
  if (seconds < 60) return seconds === 1 ? "1 second" : `${seconds} seconds`;
  return `${Math.floor(seconds / 60)} min${seconds % 60 ? ` ${seconds % 60} s` : ""}`;
};

function stepOf({ name, about, problem }: Step): HTMLElement {
  const step = make("div", "step");
  step.append(make("strong", "", name));
  if (about) step.append(" ", make("span", "about", about));
  if (problem) step.append(make("div", "step-problem", problem));
  return step;
}

/** What went on behind a reply. One line until the user opens it, and hidden while there is nothing to see. */
export class ThinkingView {
  readonly element = document.createElement("details");
  private readonly label = make("summary", "");
  private readonly body = make("div", "thoughts");
  private shown: { key: string; node: HTMLElement }[] = [];

  constructor() {
    this.element.className = "thinking";
    this.element.hidden = true;
    // Screen readers read new messages out loud. This isn't one.
    this.element.setAttribute("aria-live", "off");
    this.element.append(this.label, this.body);
  }

  show({ parts, seconds }: Thinking): void {
    this.element.hidden = !parts.length;
    const busy = seconds === undefined;
    this.element.classList.toggle("busy", busy);
    const now = busy ? latest(parts) : "";
    this.label.textContent = busy ? (now ? `Thinking: ${now}` : "Thinking…") : `Thought for ${time(seconds)}`;

    // Only what changed is drawn again, so a selection in the rest stays.
    const keys = parts.map((part) => JSON.stringify(part));
    let same = 0;
    while (same < keys.length && this.shown[same]?.key === keys[same]) same++;
    for (const { node } of this.shown.splice(same)) node.remove();
    parts.slice(same).forEach((part, i) => {
      const node = part.type === "step" ? stepOf(part) : make("div", "summary");
      if (part.type === "summary") {
        const markdown = new Markdown(node);
        markdown.add(part.text);
        markdown.done();
      }
      this.body.append(node);
      this.shown.push({ key: keys[same + i]!, node });
    });
  }
}
