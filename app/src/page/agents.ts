import type { Agents } from "../bridge.ts";
import type { AgentSettings, Question, Task } from "../core/tasks.ts";
import { waiting } from "../core/waiting.ts";
import { act, element, row } from "./cards.ts";
import { panel } from "./panels.ts";

const $ = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const { skinwalker } = window;
const working = $<HTMLButtonElement>("#working");
const form = $<HTMLFormElement>("#agent-settings");
const control = (name: keyof AgentSettings) => form.elements.namedItem(name) as HTMLInputElement & HTMLSelectElement;

const STATES: Record<Task["state"], string> = {
  waiting: "Waiting",
  working: "Working",
  done: "Done",
  failed: "Didn't work out",
  stopped: "Stopped",
};
const PLANS: Record<string, string> = { claude: "Claude", chatgpt: "ChatGPT" };
/** The tasks whose brief or report is folded open, so that a redraw leaves them so. */
const unfolded = new Set<string>();

function fold(key: string, label: string, text: string): HTMLElement {
  const made = document.createElement("details");
  made.open = unfolded.has(key);
  made.ontoggle = () => (made.open ? unfolded.add(key) : unfolded.delete(key));
  made.append(element("summary", "", label), element("pre", "", text));
  return made;
}

function questionOf({ id, state }: Task, { text, answer, by }: Question, name: string): HTMLElement {
  const made = element("div", "question", "");
  made.append(element("p", "", `It asked: ${text}`));
  const who = { character: name, user: "You", nobody: "Nobody" }[by];
  if (by === "nobody") made.append(element("p", "label", "There was no answer, so the agent decided."));
  else if (answer !== undefined) made.append(element("p", "", `${who} said: ${answer}`));
  else if (state !== "working") made.append(element("p", "label", "It was never answered."));
  else if (by === "character") made.append(element("p", "label", `${name} is thinking about it.`));
  else {
    const input = document.createElement("textarea");
    input.rows = 1;
    input.placeholder = `Answer here, or tell ${name}`;
    input.setAttribute("aria-label", "Your answer");
    made.append(input, row(act("Send the answer", "", () => skinwalker.answerTask(id, input.value))));
  }
  return made;
}

function took(ms: number): string {
  const minutes = Math.round(ms / 60_000);
  return minutes < 1 ? "less than a minute" : minutes === 1 ? "1 minute" : `${minutes} minutes`;
}

function taskCard(task: Task, name: string): HTMLElement {
  const { id, title, brief, state, step, started, ended, report, problem, files, provider, gpu, questions } = task;
  const made = document.createElement("article");
  made.dataset.state = state;
  const facts = [
    STATES[state],
    PLANS[provider] ?? provider,
    ...(gpu ? ["graphics card"] : []),
    ended ? took(ended - started) : `since ${new Date(started).toLocaleTimeString([], { timeStyle: "short" })}`,
  ];
  made.append(element("strong", "", title), element("p", "label", facts.join(" · ")));
  const open = state === "waiting" || state === "working";
  if (open) made.append(element("p", "step", step));
  made.append(...questions.map((question) => questionOf(task, question, name)));
  if (problem === "setup") made.append(element("p", "warning", "Set up or repair the sandbox first: sandbox/README.md in the project's folder says how."));
  if (problem === "sign-in" && provider === "claude") made.append(element("p", "warning", "Sign in to Claude below, then ask for it again."));
  if (report) made.append(element("p", "report", report));
  made.append(fold(id, "What the agent was asked", brief));
  made.append(
    row(
      ...(open ? [act("Stop", "quiet", () => skinwalker.stopTask(id))] : []),
      ...(files.length ? [act(files.length === 1 ? "Show the file" : `Show ${files.length} files`, "", () => skinwalker.showTaskFiles(id))] : []),
      ...(open ? [] : [act(files.length ? "Delete with its files" : "Remove", "quiet", () => skinwalker.removeTask(id))]),
    ),
  );
  return made;
}

/** What is on the page already. Only a card that changed is made again, so a step can't take a button away under the mouse. */
let cards = new Map<string, { made: string; card: HTMLElement }>();

function cardOf(task: Task, name: string): HTMLElement {
  const made = JSON.stringify({ ...task, step: "" });
  const old = cards.get(task.id);
  if (old?.made !== made) return taskCard(task, name);
  const step = old.card.querySelector(".step");
  if (step) step.textContent = task.step;
  return old.card;
}

function drawTasks({ tasks }: Agents, name: string): void {
  const busy = tasks.filter(({ state }) => state === "working");
  const asking = busy.find(waiting);
  working.hidden = !busy.length;
  working.classList.toggle("asking", !!asking);
  working.textContent = asking
    ? `The agent on "${asking.title}" asks: ${waiting(asking)!.text}`
    : busy.length === 1 ? `Agent working on "${busy[0]!.title}": ${busy[0]!.step}` : `${busy.length} agents are working. See how far they are`;
  const drawn = tasks.map((task) => cardOf(task, name));
  cards = new Map(tasks.map((task, i) => [task.id, { made: JSON.stringify({ ...task, step: "" }), card: drawn[i]! }]));
  const list = $("#tasks");
  if (!drawn.length) drawn.push(element("p", "empty", `Nothing yet. Ask ${name} for something that takes a while, such as a small game.`));
  if (drawn.length !== list.children.length || drawn.some((card, i) => card !== list.children[i])) list.replaceChildren(...drawn);
}

function options(select: HTMLSelectElement, list: [value: string, label: string][], value: string): void {
  select.replaceChildren(...list.map(([id, label]) => new Option(label, id)));
  select.value = value;
  if (select.selectedIndex < 0) select.selectedIndex = 0;
}

function drawSettings({ settings, providers }: Agents): void {
  const provider = providers.find(({ id }) => id === settings.provider) ?? providers[0]!;
  const model = provider.models.find(({ id }) => id === settings.model);
  options(control("provider"), providers.map(({ id, name }) => [id, `${name} plan`]), provider.id);
  $("#provider-about").textContent = provider.about;
  options(control("model"), [["", "The plan's default"], ...provider.models.map(({ id, name }): [string, string] => [id, name])], settings.model);
  // Without a model there is no telling what it can do, except where they are all the same.
  const efforts = model?.efforts ?? (provider.id === "claude" ? provider.models[0]!.efforts : []);
  options(control("effort"), [["", "The model's default"], ...efforts.map((one): [string, string] => [one, one])], settings.effort);
  control("effort").disabled = !efforts.length;
  for (const name of ["atOnce", "minutes", "reserve", "wait"] as const) {
    const select = control(name);
    // Someone may have written another number in settings.json.
    if (![...select.options].some(({ value }) => value === String(settings[name]))) select.add(new Option(String(settings[name])));
    select.value = String(settings[name]);
  }
  for (const name of ["on", "gpu"] as const) control(name).checked = settings[name];
  control("reserve").disabled = !settings.gpu;
  control("questions").value = settings.questions;
  control("wait").disabled = settings.questions === "nobody";
  $("#claude-sign-in").hidden = provider.id !== "claude";
}

function read(): AgentSettings {
  const word = (name: keyof AgentSettings) => control(name).value;
  return {
    on: control("on").checked,
    provider: word("provider"),
    model: word("model"),
    effort: word("effort"),
    atOnce: Number(word("atOnce")),
    minutes: Number(word("minutes")),
    gpu: control("gpu").checked,
    reserve: Number(word("reserve")),
    questions: word("questions") as AgentSettings["questions"],
    wait: Number(word("wait")),
  };
}

export function showAgents(agents: Agents, name: string): void {
  const toggle = panel($("#show-agents"), $("#agents"));
  working.onclick = toggle;
  for (const place of document.querySelectorAll("#agents [data-name]")) place.textContent = name;
  $("[data-answers]").textContent = `${name} answers, or asks me`;
  $("#claude-sign-in").append(row(act("Sign in to Claude", "", () => skinwalker.signInAgents())));
  form.onsubmit = (event) => event.preventDefault();
  form.onchange = async (event) => {
    const chosen = read();
    // The other plan has other models, and another model has other efforts.
    const { name: changed } = event.target as HTMLInputElement;
    if (changed === "provider") chosen.model = "";
    if (changed === "provider" || changed === "model") chosen.effort = "";
    drawSettings(await skinwalker.useAgents(chosen));
  };
  drawTasks(agents, name);
  drawSettings(agents);
  $("#show-agents").addEventListener("click", async () => drawSettings(await skinwalker.agents()));
  skinwalker.onAgents((changed) => drawTasks(changed, name));
}
