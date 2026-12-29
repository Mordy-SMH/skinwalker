import type { Todos } from "../bridge.ts";
import { todoMoment, type Moment } from "../core/animations.ts";
import { REPEATS, writeTime, type CheckIns, type Repeat } from "../core/check-ins.ts";
import type { Todo, TodoChange } from "../core/todos.ts";
import { act, element, row } from "./cards.ts";
import { panel } from "./panels.ts";

const $ = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const { skinwalker } = window;
const reminder = $<HTMLButtonElement>("#next-todo");
const settings = $<HTMLFormElement>("#check-ins");
const control = (name: keyof CheckIns) => settings.elements.namedItem(name) as HTMLInputElement & HTMLSelectElement;

const HOUR = 3_600_000;
const NAMES: Record<Repeat, string> = { once: "Once", daily: "Every day", weekdays: "Monday to Friday", weekly: "Every week" };

/** Such as "18:00", "tomorrow, 18:00" or "Fri, 2 Jan, 18:00". */
function when(time: number): string {
  const date = new Date(time);
  const at = date.toLocaleTimeString([], { timeStyle: "short" });
  const days = Math.round((new Date(time).setHours(0, 0, 0, 0) - new Date().setHours(0, 0, 0, 0)) / (24 * HOUR));
  const day = { "-1": "yesterday", "0": "today", "1": "tomorrow" }[days];
  return `${day ?? date.toLocaleDateString([], { weekday: "short", day: "numeric", month: "short" })}, ${at}`;
}

/** A form for a new to-do, or for one that is there already. */
function formOf(label: string, todo: Todo | null, send: (change: TodoChange) => Promise<string | null>, ...more: HTMLElement[]): HTMLFormElement {
  const form = document.createElement("form");
  form.className = "todo-form";
  const title = Object.assign(document.createElement("input"), { name: "title", placeholder: "What do you have to do?", maxLength: 200, value: todo?.title ?? "" });
  title.setAttribute("aria-label", "What to do");
  const due = Object.assign(document.createElement("input"), { name: "due", type: "datetime-local", value: todo?.due ? writeTime(todo.due) : "" });
  due.setAttribute("aria-label", "When it is due");
  const repeat = Object.assign(document.createElement("select"), { name: "repeat" });
  repeat.append(...REPEATS.map((one) => new Option(NAMES[one], one)));
  repeat.value = todo?.repeat ?? "once";
  repeat.setAttribute("aria-label", "How often");
  const submit = act(label, "", async () => {
    // A time that is only half filled in would count as none.
    if (due.validity.badInput) return "Fill in the whole time, or clear it.";
    form.parentElement?.querySelectorAll(".warning").forEach((old) => old.remove());
    const problem = await send({ title: title.value, due: due.value, repeat: repeat.value });
    if (problem) return problem;
    title.value = due.value = "";
    repeat.value = "once";
    title.focus();
    return null;
  });
  form.onsubmit = (event) => {
    event.preventDefault();
    submit.click();
  };
  form.append(title, due, repeat, row(submit, ...more));
  return form;
}

/** The to-dos that are being changed. A redraw leaves their forms alone. */
const editing = new Map<string, HTMLElement>();
let shown: Todos;

function card(todo: Todo): HTMLElement {
  const { id, title, due, repeat, done, doneAt } = todo;
  const edited = editing.get(id);
  if (edited && !done) return edited;
  const made = document.createElement("article");
  if (!done && due !== null && due < Date.now()) made.dataset.state = "over";
  const facts = [
    ...(done ? [`Done ${when(doneAt!)}`] : due === null ? ["No time"] : [`${due < Date.now() ? "Was due" : "Due"} ${when(due)}`]),
    ...(repeat === "once" ? [] : [NAMES[repeat]]),
    ...(repeat !== "once" && doneAt ? [`last done ${when(doneAt)}`] : []),
  ];
  made.append(element("strong", "", title), element("p", "label", facts.join(" · ")));
  const change = element("button", "quiet", "Change") as HTMLButtonElement;
  change.type = "button";
  change.onclick = () => {
    const stop = () => {
      editing.delete(id);
      drawList();
    };
    const cancel = element("button", "quiet", "Cancel") as HTMLButtonElement;
    cancel.type = "button";
    cancel.onclick = stop;
    const place = document.createElement("article");
    const save = async (changes: TodoChange) => {
      const problem = await skinwalker.changeTodo(id, changes);
      if (!problem) stop();
      return problem;
    };
    place.append(formOf("Save", todo, save, cancel));
    editing.set(id, place);
    drawList();
    place.querySelector("input")!.focus();
  };
  made.append(
    row(
      act(done ? "Not done after all" : "Done", done ? "quiet" : "", () => skinwalker.finishTodo(id, !done)),
      ...(done ? [] : [change]),
      act("Remove", "quiet", () => skinwalker.removeTodo(id)),
    ),
  );
  return made;
}

let drawn = "";
function drawList(): void {
  const { list } = shown;
  const open = list.filter(({ done }) => !done);
  const done = list.filter((todo) => todo.done);
  for (const id of editing.keys()) if (!open.some((todo) => todo.id === id)) editing.delete(id);
  // Only when something looks different, so a button can't be taken away under the mouse.
  const now = Date.now();
  const looks = JSON.stringify([new Date(now).toDateString(), [...editing.keys()], list.map(({ next, chosen, asked, ...todo }) => [todo, !!todo.due && todo.due < now])]);
  if (looks !== drawn) {
    drawn = looks;
    $("#open-todos").replaceChildren(...(open.length ? open.map(card) : [element("p", "empty", "Nothing to do.")]));
    $("#done-todos").hidden = !done.length;
    $("#done-todos summary").textContent = `Done (${done.length})`;
    $("#done-todos div").replaceChildren(...done.map(card));
  }
  const over = open.filter(({ due }) => due !== null && due < now);
  // The list is in the order of time.
  const next = open.find(({ due }) => due !== null && due < now + 24 * HOUR);
  reminder.hidden = !next;
  reminder.classList.toggle("over", over.length > 0);
  if (next) reminder.textContent = over.length > 1 ? `${over.length} to-dos were due already` : `${over.length ? "Was due" : "Next"} ${when(next.due!)}: ${next.title}`;
}

function drawPause(): void {
  const { pausedUntil, settings } = shown;
  const paused = pausedUntil > Date.now();
  const looks = `${settings.on} ${paused && pausedUntil}`;
  const place = $("#pause");
  if (place.dataset.looks === looks) return;
  place.dataset.looks = looks;
  place.hidden = !settings.on;
  const tomorrow = () => {
    const morning = new Date();
    morning.setDate(morning.getDate() + 1);
    morning.setHours(0, 0, 0, 0);
    return Math.ceil((morning.getTime() - Date.now()) / 60_000);
  };
  place.replaceChildren(
    ...(paused
      ? [element("p", "", `Paused until ${when(pausedUntil)}.`), row(act("Start again", "", () => skinwalker.pauseCheckIns(0)))]
      : [
          row(
            act("Pause for an hour", "quiet", () => skinwalker.pauseCheckIns(60)),
            act("Pause for today", "quiet", () => skinwalker.pauseCheckIns(tomorrow())),
          ),
        ]),
  );
}

function drawSettings(): void {
  const { settings } = shown;
  control("on").checked = settings.on;
  for (const name of ["again", "first"] as const) {
    const select = control(name);
    // Someone may have written another number in settings.json.
    if (![...select.options].some(({ value }) => value === String(settings[name]))) select.add(new Option(String(settings[name])));
    select.value = String(settings[name]);
  }
  for (const name of ["quietFrom", "quietTo"] as const) if (document.activeElement !== control(name)) control(name).value = settings[name];
}

export function showTodos(todos: Todos, name: string, moment: (name: Moment) => void): void {
  shown = todos;
  const toggle = panel($("#show-todos"), $("#todos"));
  reminder.onclick = toggle;
  for (const place of document.querySelectorAll("#todos [data-name]")) place.textContent = name;
  $("#new-todo").append(formOf("Add", null, (todo) => skinwalker.addTodo(todo)));
  const attempt = (label: string, seconds: number) =>
    act(label, "quiet", async () => {
      const problem = await skinwalker.tryCheckIn(seconds);
      if (!problem) toggle();
      return problem;
    });
  $("#try-check-in").append(row(attempt("Check on me now", 0), attempt("In 10 seconds", 10)));
  settings.onsubmit = (event) => event.preventDefault();
  settings.onchange = () => {
    if (!settings.reportValidity()) return;
    void skinwalker.useCheckIns({
      on: control("on").checked,
      again: Number(control("again").value),
      first: Number(control("first").value),
      quietFrom: control("quietFrom").value,
      quietTo: control("quietTo").value,
    });
  };
  const draw = () => {
    drawList();
    drawPause();
  };
  draw();
  drawSettings();
  // Things become due, and pauses end, without anyone changing them.
  setInterval(draw, 10_000);
  skinwalker.onTodos((changed) => {
    const happened = todoMoment(shown.list, changed.list);
    shown = changed;
    draw();
    drawSettings();
    if (happened) moment(happened);
  });
}
