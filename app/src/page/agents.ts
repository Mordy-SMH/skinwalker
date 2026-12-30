import type { Agents } from "../bridge.ts";
import type { AgentSettings, Task } from "../core/tasks.ts";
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

/** One thing said, by whoever is on that side. */
function said(who: "agent" | "character" | "user", name: string, text: string, ...more: HTMLElement[]): HTMLElement {
  const made = element("div", `said ${who}`, "");
  made.append(element("small", "", { agent: "Agent", character: name, user: "You" }[who]), element("p", "", text), ...more);
  return made;
}

/** Everything that was said about a task, in order. It grows while the agent works. */
function talkOf(task: Task, name: string): HTMLElement {
  const { id, brief, opening, verdict, questions, state, step, report } = task;
  const talk = element("div", "talk", "");
  talk.setAttribute("role", "log");
  talk.append(opening ? said("character", name, opening, fold(id, "The brief", brief)) : said("character", name, brief));
  for (const { text, by, hold, says, answer } of questions) {
    talk.append(said("agent", name, text));
    if (hold) talk.append(said("character", name, hold));
    if (by === "nobody") talk.append(element("p", "label", "Nobody answered, so the agent decided by itself."));
    else if (answer !== undefined)
      talk.append(by === "user" ? said("user", name, answer) : said("character", name, says ?? answer, ...(says ? [element("p", "label", `In short: ${answer}`)] : [])));
    else if (state !== "working") talk.append(element("p", "label", "It never got an answer."));
    else if (by === "character") talk.append(element("p", "label", `${name} is thinking of an answer…`));
    else talk.append(answerBox(id, name));
  }
  if (state === "waiting" || state === "working") talk.append(element("p", "step", step));
  // Why a task ended early is mostly the app's own explanation.
  if (report) talk.append(state !== "done" ? element("p", "label", report) : said("agent", name, report));
  if (verdict) talk.append(said("character", name, verdict));
  return talk;
}

function answerBox(id: string, name: string): HTMLElement {
  const made = element("div", "answer", "");
  const input = document.createElement("textarea");
  input.rows = 1;
  input.placeholder = `Answer here, or tell ${name}`;
  input.setAttribute("aria-label", "Your answer");
  made.append(input, row(act("Send the answer", "", () => skinwalker.answerTask(id, input.value))));
  return made;
}

function took(ms: number): string {
  const minutes = Math.round(ms / 60_000);
  return minutes < 1 ? "less than a minute" : minutes === 1 ? "1 minute" : `${minutes} minutes`;
}

function taskCard(task: Task, name: string): HTMLElement {
  const { id, title, state, started, ended, problem, files, provider, gpu, project, outcome } = task;
  const made = document.createElement("article");
  made.dataset.state = state;
  const facts = [
    STATES[state],
    ...(project ? [project.name] : []),
    PLANS[provider] ?? provider,
    ...(gpu ? ["graphics card"] : []),
    ended ? took(ended - started) : `since ${new Date(started).toLocaleTimeString([], { timeStyle: "short" })}`,
  ];
  made.append(element("strong", "", title), element("p", "label", facts.join(" · ")));
  const open = state === "waiting" || state === "working";
  made.append(talkOf(task, name));
  if (outcome) made.append(element("p", "label", outcome));
  if (problem === "setup") made.append(element("p", "warning", "Set up or repair the sandbox first: sandbox/README.md in the project's folder says how."));
  if (problem === "sign-in" && provider === "claude") made.append(element("p", "warning", "Sign in to Claude below, then ask for it again."));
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
  const talking = busy.find(({ questions }) => questions.some(({ answer }) => answer === undefined));
  working.hidden = !busy.length;
  working.classList.toggle("asking", !!asking);
  working.textContent = asking
    ? `The agent on "${asking.title}" asks: ${waiting(asking)!.text}`
    : talking ? `${name} is dealing with the agent on "${talking.title}". Watch them`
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
