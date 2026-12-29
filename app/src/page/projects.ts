import type { Shown } from "../bridge.ts";
import type { ChatList } from "../core/chats.ts";
import type { ProjectInfo } from "../core/projects.ts";
import { act, element, row } from "./cards.ts";
import { panel } from "./panels.ts";

const $ = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const { skinwalker } = window;
const screen = $("#projects");
const all = $("#all-projects");
const one = $("#one-project");
const chip = $<HTMLButtonElement>("#chat-project");
const form = $<HTMLFormElement>("#new-project");

const count = (many: number, what: string) => `${many} ${what}${many === 1 ? "" : "s"}`;
const sizeOf = (bytes: number) => (bytes < 1000 ? `${bytes} B` : bytes < 1_000_000 ? `${Math.round(bytes / 1000)} KB` : `${(bytes / 1_000_000).toFixed(1)} MB`);

/** The Projects screen: a list, or one project. `chatBar` puts another chat on screen. */
export function showProjects(first: ProjectInfo[], firstChats: ChatList, name: string, chatBar: { change(work: Promise<Shown>): void; name(projects: ProjectInfo[]): void }): void {
  let projects = first;
  let chats = firstChats;
  /** The project on this screen, if it isn't the list. */
  let shown = "";
  /** What was typed but not saved yet. It must survive a redraw. */
  let draft: { name: string; instructions: string } | null = null;
  let deleting = false;
  /** What went wrong, and in which part of the screen. A change redraws the screen, so the button can't keep it. */
  let warning = { where: "", text: "" };

  const toggle = panel($("#show-projects"), screen);
  /** Leave this screen for a chat. */
  const goTo = (work: Promise<Shown>) => {
    toggle();
    chatBar.change(work);
  };
  const go = (id: string) => {
    shown = id;
    draft = null;
    deleting = false;
    warning = { where: "", text: "" };
    draw();
    screen.scrollTop = 0;
  };
  /** Chats of a project change without leaving the screen. */
  const move = async (id: string, project: string) => (await skinwalker.moveChat(id, project)).problem ?? null;

  /** Do something, and show under that part what went wrong. */
  const trying = (where: string, work: () => Promise<string | null>) => async () => {
    warning = { where, text: (await work()) ?? "" };
    draw();
    return null;
  };

  function section(where: string, title: string, ...content: HTMLElement[]): HTMLElement {
    const made = document.createElement("section");
    made.append(element("h2", "", title), ...content);
    if (warning.text && warning.where === where) made.append(element("p", "warning", warning.text));
    return made;
  }

  function rows(lines: HTMLElement[][], none: string): HTMLElement {
    if (!lines.length) return element("p", "empty", none);
    const list = element("ul", "rows", "");
    for (const line of lines) {
      const made = document.createElement("li");
      made.append(...line);
      list.append(made);
    }
    return list;
  }

  function about(project: ProjectInfo): HTMLElement {
    const made = document.createElement("form");
    made.className = "project-form";
    const text = document.createElement("input");
    text.maxLength = 60;
    text.required = true;
    const instructions = document.createElement("textarea");
    instructions.maxLength = 8000;
    instructions.placeholder = "What it is, what matters to you, and how you want it done";
    ({ name: text.value, instructions: instructions.value } = draft ?? project);
    const save = element("button", "", "Save") as HTMLButtonElement;
    save.type = "submit";
    const check = () => (save.disabled = !draft);
    made.oninput = () => {
      const now = { name: text.value, instructions: instructions.value };
      draft = now.name === project.name && now.instructions === project.instructions ? null : now;
      check();
    };
    made.onsubmit = async (event) => {
      event.preventDefault();
      const sent = draft;
      if (!sent) return;
      // The change comes back as a redraw, which should show what was saved.
      draft = null;
      const problem = await skinwalker.changeProject(project.id, sent);
      if (problem) draft = sent;
      warning = { where: "about", text: problem ?? "" };
      draw();
    };
    const field = (label: string, control: HTMLElement) => {
      const wrap = document.createElement("label");
      wrap.append(element("span", "", label), control);
      return wrap;
    };
    made.append(field("Name", text), field(`Instructions for ${name} and the agents`, instructions), row(save));
    check();
    return made;
  }

  function drawOne(project: ProjectInfo): void {
    const { id, files } = project;
    const own = chats.all.filter((chat) => chat.project === id);
    const open = chats.all.find((chat) => chat.id === chats.open);
    const back = act("← All projects", "quiet", async () => (go(""), null));
    const chatRows = own.map((chat) => [
      act(chat.title, "", async () => (chat.id === chats.open ? toggle() : goTo(skinwalker.openChat(chat.id)), null)),
      act("Take out", "", trying("chats", () => move(chat.id, ""))),
    ]);
    const fileRows = files.slice(0, 300).map(({ path, size }) => [
      act(path, "", trying("files", () => skinwalker.openProjectFile(id, path))),
      element("small", "", sizeOf(size)),
      act("Remove", "", trying("files", () => skinwalker.removeProjectFile(id, path))),
    ]);
    one.replaceChildren(
      row(back),
      section("about", project.name, about(project)),
      section(
        "chats",
        "Chats",
        rows(chatRows, "None yet."),
        row(
          act("New chat in this project", "", async () => (goTo(skinwalker.newChat(id)), null)),
          ...(open && !open.project ? [act("Add the open chat", "quiet", trying("chats", () => move(open.id, id)))] : []),
        ),
      ),
      section(
        "files",
        "Files",
        rows(fileRows, "None yet. Add your own, or let agents make them."),
        ...(files.length > fileRows.length ? [element("p", "label", `and ${files.length - fileRows.length} more in the folder`)] : []),
        element(
          "p",
          "label",
          `These are copies, so your originals stay as they are. ${name} can read and change them in this project's chats. Agents get all of them, and agents are on the internet, so don't add secrets. What an agent changes comes back here, and the version before it is kept.`,
        ),
        row(
          act("Add files", "", trying("files", () => skinwalker.addProjectFiles(id, "files"))),
          act("Add a folder", "quiet", trying("files", () => skinwalker.addProjectFiles(id, "folder"))),
          act("Show in Explorer", "quiet", trying("files", () => skinwalker.showProjectFiles(id, "files"))),
          ...(project.earlier ? [act("Earlier versions", "quiet", trying("files", () => skinwalker.showProjectFiles(id, "earlier")))] : []),
        ),
      ),
      section(
        "delete",
        "Delete",
        element("p", "label", deleting ? `Delete “${project.name}”? Its files go to the Recycle Bin.` : "Its files go to the Recycle Bin. Its chats stay, outside any project."),
        deleting
          ? row(
              act("Delete the project", "", trying("delete", () => skinwalker.removeProject(id))),
              act("Keep it", "quiet", async () => ((deleting = false), draw(), null)),
            )
          : row(act("Delete the project…", "quiet", async () => ((deleting = true), draw(), null))),
      ),
    );
  }

  function drawList(): void {
    const cards = projects.map((project) => {
      const { id, files, instructions } = project;
      const card = document.createElement("article");
      const talks = chats.all.filter((chat) => chat.project === id).length;
      card.append(element("strong", "", project.name), element("p", "label", `${count(talks, "chat")} · ${count(files.length, "file")}`));
      if (instructions) card.append(element("p", "", instructions.length > 160 ? `${instructions.slice(0, 160)}…` : instructions));
      card.append(row(act("Open", "", async () => (go(id), null)), act("New chat", "quiet", async () => (goTo(skinwalker.newChat(id)), null))));
      return card;
    });
    if (!cards.length)
      cards.push(element("p", "empty", `Nothing yet. A project keeps the chats, files and instructions for something bigger together, and agents build on each other's work in it.`));
    $("#project-list").replaceChildren(...cards);
  }

  function draw(): void {
    chatBar.name(projects);
    const current = projects.find(({ id }) => id === chats.project);
    chip.hidden = !current;
    chip.textContent = current?.name ?? "";
    chip.title = `This chat is in the project “${current?.name ?? ""}”`;
    const project = projects.find(({ id }) => id === shown);
    if (!project) shown = "";
    all.hidden = !!project;
    one.hidden = !project;
    if (screen.hidden) return;
    if (!project) return drawList();
    // Someone may be typing.
    const typing = document.activeElement;
    const at = [...one.querySelectorAll("input, textarea")].indexOf(typing as HTMLElement);
    const cursor = at >= 0 ? (typing as HTMLInputElement).selectionStart : null;
    const scrolled = [...one.querySelectorAll(".rows")].map(({ scrollTop }) => scrollTop);
    drawOne(project);
    one.querySelectorAll(".rows").forEach((list, i) => (list.scrollTop = scrolled[i] ?? 0));
    const again = [...one.querySelectorAll<HTMLInputElement>("input, textarea")][at];
    again?.focus();
    again?.setSelectionRange(cursor, cursor);
  }

  const look = async () => {
    projects = await skinwalker.projects();
    draw();
  };
  form.onsubmit = async (event) => {
    event.preventDefault();
    const input = form.elements.namedItem("name") as HTMLInputElement;
    form.parentElement!.querySelector(".warning")?.remove();
    const made = await skinwalker.addProject(input.value);
    if ("problem" in made) return void form.after(element("p", "warning", made.problem));
    input.value = "";
    projects = await skinwalker.projects();
    go(made.id);
  };
  $("#show-projects").addEventListener("click", () => {
    if (screen.hidden) return;
    go("");
    void look();
  });
  chip.onclick = () => {
    const { project } = chats;
    toggle();
    go(project);
    void look();
  };
  // The user can put files in the folder outside the app.
  addEventListener("focus", () => !screen.hidden && void look());
  skinwalker.onProjects((changed) => {
    projects = changed;
    draw();
  });
  skinwalker.onChats((changed) => {
    chats = changed;
    draw();
  });
  draw();
}
