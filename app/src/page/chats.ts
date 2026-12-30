import type { Shown } from "../bridge.ts";
import type { ChatInfo, ChatList } from "../core/chats.ts";
import type { ProjectInfo } from "../core/projects.ts";

const $ = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const { skinwalker } = window;
const bar = $("#chat-bar");
const title = $<HTMLButtonElement>("#show-chats");
const start = $<HTMLButtonElement>("#new-chat");
const panel = $("#chats");

const today = new Intl.DateTimeFormat(undefined, { timeStyle: "short" });
const earlier = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });
function when(at: number): string {
  const date = new Date(at);
  return (date.toDateString() === new Date().toDateString() ? today : earlier).format(date);
}

function button(label: string, className: string, name: string, work: () => void): HTMLButtonElement {
  const made = document.createElement("button");
  made.type = "button";
  made.className = className;
  made.textContent = label;
  // Every row has the same buttons, so say which chat this one is for.
  made.ariaLabel = `${label} ${name}`;
  made.onclick = work;
  return made;
}

/** The bar above the chat, and the list of chats it opens. `show` puts another chat on screen. */
export function showChats(first: ChatList, show: (work: Promise<Shown>) => Promise<void>): { change(work: Promise<Shown>): void; name(projects: ProjectInfo[]): void } {
  let chats = first;
  /** The names of the projects, by id. */
  let projects = new Map<string, string>();
  /** The row being renamed or deleted, which must survive a redraw. */
  let editing: { id: string; how: "rename" | "delete" } | null = null;

  const change = (work: Promise<Shown>) => {
    // The list can arrive after the answer, so take it from there too.
    void work.then((shown) => update(shown.chats));
    void show(work);
  };
  const update = (changed: ChatList) => {
    chats = changed;
    // A reply can finish while a name is being typed. The list catches up afterwards.
    if (!editing) draw();
  };
  const toggle = (open: boolean) => {
    panel.hidden = !open;
    title.setAttribute("aria-expanded", String(open));
    editing = null;
    draw();
  };
  const edit = (next: typeof editing) => {
    editing = next;
    draw();
  };

  function row(chat: ChatInfo): HTMLElement {
    const made = document.createElement("li");
    if (chat.id === chats.open) made.ariaCurrent = "true";
    if (editing?.id === chat.id && editing.how === "rename") {
      const form = document.createElement("form");
      const input = document.createElement("input");
      input.value = chat.title;
      input.maxLength = 80;
      input.ariaLabel = "Chat name";
      const save = button("Save", "", chat.title, () => {});
      save.type = "submit";
      form.append(input, save, button("Cancel", "quiet", chat.title, () => edit(null)));
      form.onsubmit = (event) => {
        event.preventDefault();
        editing = null;
        void change(skinwalker.renameChat(chat.id, input.value));
      };
      made.append(form);
      return made;
    }
    if (editing?.id === chat.id) {
      const question = document.createElement("p");
      question.textContent = `Delete “${chat.title}” for good?`;
      made.append(
        question,
        button("Delete", "", chat.title, () => {
          editing = null;
          void change(skinwalker.deleteChat(chat.id));
        }),
        button("Keep", "quiet", chat.title, () => edit(null)),
      );
      return made;
    }
    const open = button(chat.title, "open", "", () => {
      toggle(false);
      if (chat.id !== chats.open) void change(skinwalker.openChat(chat.id));
    });
    open.ariaLabel = null;
    const time = document.createElement("small");
    time.textContent = [when(chat.at), projects.get(chat.project)].filter(Boolean).join(" · ");
    open.append(time);
    made.append(
      open,
      button("Rename", "small", chat.title, () => edit({ id: chat.id, how: "rename" })),
      button("Delete", "small", chat.title, () => edit({ id: chat.id, how: "delete" })),
    );
    return made;
  }

  function draw(): void {
    const { all, open } = chats;
    title.textContent = all.find(({ id }) => id === open)?.title ?? "New chat";
    // An empty chat in a project can still be swapped for one outside.
    start.disabled = !all.some(({ id }) => id === open) && !chats.project;
    if (panel.hidden) return;
    const list = document.createElement("ul");
    list.append(...all.map(row));
    const empty = document.createElement("p");
    empty.textContent = "No chats yet.";
    panel.replaceChildren(all.length ? list : empty);
    // Where the user goes on typing or choosing.
    const next = editing && panel.querySelector<HTMLElement>("input, li > p + button + button");
    next?.focus();
    if (next instanceof HTMLInputElement) next.select();
  }

  title.onclick = () => toggle(!!panel.hidden);
  start.onclick = () => {
    toggle(false);
    void change(skinwalker.newChat());
  };
  addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || panel.hidden) return;
    if (editing) edit(null);
    else {
      toggle(false);
      title.focus();
    }
  });
  skinwalker.onChats(update);
  bar.hidden = false;
  draw();
  return {
    change(work) {
      toggle(false);
      change(work);
    },
    name(all) {
      projects = new Map(all.map(({ id, name }) => [id, name]));
      if (!editing) draw();
    },
  };
}
