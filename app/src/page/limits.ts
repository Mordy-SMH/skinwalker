import type { Limit } from "../core/brain.ts";

const { skinwalker } = window;
const box = document.querySelector<HTMLElement>("#limits")!;

/** "5-hour limit", "7-day limit". ChatGPT can be a minute off, so this rounds. */
function length(minutes: number): string {
  const hours = Math.round(minutes / 60);
  const [count, unit] = hours >= 48 ? [Math.round(hours / 24), "day"] : [hours, "hour"];
  return `${count}-${unit} limit`;
}

function when(time: number): string {
  const date = new Date(time);
  const today = date.toDateString() === new Date().toDateString();
  return date.toLocaleString([], { ...(!today && { month: "short", day: "numeric" }), hour: "numeric", minute: "2-digit" });
}

function draw({ name, minutes, used, resetsAt }: Limit): HTMLElement {
  const row = document.createElement("div");
  const title = [name, minutes && length(minutes)].filter(Boolean).join(", ") || "Plan limit";
  const label = document.createElement("span");
  label.textContent = `${title}: ${Math.round(used)}% used`;
  const bar = document.createElement("progress");
  bar.max = 100;
  bar.value = used;
  bar.ariaLabel = `${title}, used`;
  row.append(label, bar);
  if (resetsAt) {
    const reset = document.createElement("small");
    reset.textContent = `Resets ${when(resetsAt)}`;
    row.append(reset);
  }
  row.classList.toggle("nearly", used >= 90);
  return row;
}

/** Ask ChatGPT how much of the plan is used, and show only what it says. */
export async function showLimits(): Promise<void> {
  const limits = await skinwalker.limits();
  box.hidden = false;
  if (limits?.length) box.replaceChildren(...limits.map(draw));
  else box.textContent = "ChatGPT isn't saying how much of your plan is used right now.";
}
