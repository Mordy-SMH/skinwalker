/** What a task needs for its files to be found. */
export interface Made {
  id: string;
  title: string;
  /** Paths inside the task's folder, with "/" between the parts. */
  files: string[];
  /** The task that this one carries on from. */
  after?: string;
}

/** What a link leads to. The path is a file or a folder that is really there, or empty for all of the task's files. */
export interface Target {
  id: string;
  title: string;
  path: string;
}

/** A link in Markdown to one of a task's files, or to all of them. */
export function linkTo({ id }: Pick<Made, "id">, path = ""): string {
  const name = (path.split("/").pop() || "the files").replace(/[[\]\\`*_~]/g, "\\$&");
  return `[${name}](${addressOf({ id, path })})`;
}

export function addressOf({ id, path }: Pick<Target, "id" | "path">): string {
  const parts = path ? path.split("/") : [];
  return `task:${[id, ...parts.map((part) => encodeURIComponent(part).replace(/[()'*!]/g, (mark) => `%${mark.charCodeAt(0).toString(16)}`))].join("/")}`;
}

/**
 * Find the file that a link means. The character writes links by hand, so the address can be a little off:
 * the agent's own "/work/game.py", the task's title in place of its id, or no task at all. The answer always
 * comes from the lists of files, so a link leads to something a task made or nowhere. The latest task comes first.
 */
export function findFile(link: string, tasks: Made[]): Target | null {
  if (/^(https?|mailto):/i.test(link)) return null;
  // A name can hold a "%" of its own.
  for (const address of new Set([decoded(link), link])) {
    const parts = address
      .replace(/\\/g, "/")
      .replace(/^[a-z][a-z\d+.-]*:/i, "")
      .split("/")
      .filter((part) => part && part !== ".");
    const at = parts.findIndex((part) => tasks.some(({ id }) => id === part.toLowerCase()));
    if (at >= 0) {
      const task = tasks.find(({ id }) => id === parts[at]!.toLowerCase())!;
      const found = inFamily(parts.slice(at + 1), task, tasks);
      if (found) return found;
      continue;
    }
    if (/^task:/i.test(link)) {
      const first = parts.shift() ?? "";
      // That task was deleted. A file of the same name elsewhere isn't what was meant.
      if (/^[\da-f]{8}$/i.test(first)) return null;
      const named = bare(first) && tasks.find(({ title }) => bare(title) === bare(first));
      if (named) {
        const found = inFamily(parts, named, tasks);
        if (found) return found;
        continue;
      }
      // "task:game.py" has no task, and "task:ID/game.py" has something that isn't one.
      if (!parts.length && first) parts.push(first);
    }
    for (const task of tasks) {
      const found = inTask(parts, task);
      // Without a word about the task, all of its files can't be what was meant.
      if (found?.path) return found;
    }
  }
  return null;
}

/** In the task itself, or else in one that carries on from it or that it carries on from. */
function inFamily(parts: string[], task: Made, tasks: Made[]): Target | null {
  const own = inTask(parts, task);
  if (own) return own;
  const root = (one: Made, steps = tasks.length): string => {
    const before = steps > 0 && tasks.find(({ id }) => id === one.after);
    return before ? root(before, steps - 1) : one.id;
  };
  for (const other of tasks) {
    const found = other !== task && root(other) === root(task) ? inTask(parts, other) : null;
    if (found?.path) return found;
  }
  return null;
}

function inTask(parts: string[], { id, title, files }: Made): Target | null {
  if (!files.length) return null;
  const at = (path: string): Target => ({ id, title, path });
  // Where the files are in the agent's computer.
  for (const path of [parts, ...(parts[0] === "work" ? [parts.slice(1)] : [])].map((some) => some.join("/"))) {
    if (!path || files.includes(path)) return at(path);
    const same = files.find((file) => plain(file) === plain(path));
    if (same) return at(same);
    if (files.some((file) => file.startsWith(`${path}/`))) return at(path);
  }
  // The right name in the wrong folder, if only one file has it.
  const name = plain(parts.at(-1) ?? "");
  const alike = files.filter((file) => plain(file).split("/").pop() === name);
  return alike.length === 1 ? at(alike[0]!) : null;
}

/** The same letters can be written in two ways, such as "é" as one sign or two. */
const plain = (words: string) => words.normalize("NFC").toLowerCase();
const bare = (words: string) => words.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

function decoded(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}
