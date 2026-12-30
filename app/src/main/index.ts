import { appendFileSync, createReadStream, existsSync, mkdirSync, readFileSync } from "node:fs";
import { stat } from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import { Readable } from "node:stream";
import { pathToFileURL } from "node:url";
import { app, BrowserWindow, dialog, ipcMain, Menu, net, protocol, powerMonitor, screen, shell, type MediaAccessPermissionRequest } from "electron";
import type { Access, Aside, Agents, Models, Shown, ShownCharacter, State, Todos as ShownTodos } from "../bridge.ts";
import { readCheckIns, type CheckIns } from "../core/check-ins.ts";
import { Assistant, type Added } from "../core/assistant.ts";
import { Chats } from "../core/chats.ts";
import { consult } from "../core/consult.ts";
import { Files, readNewFiles, type Seen } from "../core/files.ts";
import { Folders } from "../core/folders.ts";
import { Memory } from "../core/memory.ts";
import type { Piece } from "../core/cues.ts";
import { Narrator, type Part } from "../core/narrator.ts";
import { Projects } from "../core/projects.ts";
import { readPictures } from "../core/pictures.ts";
import { MOST_FILES } from "../core/recognize.ts";
import { save } from "../core/save.ts";
import type { Spot } from "../core/spot.ts";
import { readSettings as readAgentSettings, harmless, Tasks, type AgentSettings } from "../core/tasks.ts";
import type { Thinking } from "../core/thinking.ts";
import { Todos, type TodoChange } from "../core/todos.ts";
import { Whitelist } from "../core/whitelist.ts";
import { carryOut } from "./actions.ts";
import { CHATGPT, CLAUDE, sandbox, saveFromOutside, signInToClaude, type Provider } from "./agents.ts";
import { listCharacters, readCharacter, type Pack } from "./characters.ts";
import { CodexBrain, type CodexOptions } from "./codex.ts";
import { Desktop } from "./desktop.ts";
import { Ears } from "./ears.ts";
import { Looker } from "./looker.ts";
import { SPEECH_MODEL } from "./speech-model.ts";
import { Voice } from "./voice.ts";

/** settings.json. Every entry is optional. */
interface Settings {
  character?: string;
  charactersFolder?: string;
  model?: string;
  effort?: string;
  desktop?: Spot;
  /** False once the user has turned it off. */
  voice?: boolean;
  agents?: Partial<AgentSettings>;
  checkIns?: Partial<CheckIns>;
}

const PAGE = "app://skinwalker";
/** Characters of a chat the page shows. */
const SHOWN = 200_000;
/** What the page may load from a chat. Nothing here can run. */
const SHOWN_FILES = /\.(png|jpg|pdf|mp4|webm|mkv|mov|m4v|mp3|m4a|m4b|aac|wav|ogg|oga|opus|flac)$/;
/** Seconds without the mouse or keyboard after which the user has walked away. */
const AWAY = 600;
/** How often to look whether it is time to check in, in milliseconds. */
const LOOK_EVERY = 5000;

// Tests point this at an empty folder.
if (process.env.SKINWALKER_DATA) app.setPath("userData", resolve(process.env.SKINWALKER_DATA));
const data = app.getPath("userData");
const settingsFile = join(data, "settings.json");

protocol.registerSchemesAsPrivileged([
  { scheme: "app", privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
]);

app.on("web-contents-created", (_, contents) => {
  contents.on("will-navigate", (event) => event.preventDefault());
  // A link the user clicked in the chat goes to their browser.
  contents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
    return { action: "deny" };
  });
});

if (!app.requestSingleInstanceLock()) app.quit();
else void app.whenReady().then(start);

async function start(): Promise<void> {
  mkdirSync(data, { recursive: true });
  const problems: string[] = [];
  const settings = readSettings(problems);
  const charactersFolder = resolve(settings.charactersFolder ?? join(app.getAppPath(), "../characters"));
  const characters = listCharacters(charactersFolder);
  const chosen = settings.character ?? characters[0];

  const kept = join(data, "memory", chosen ?? "nobody");
  serve({ "/characters/": charactersFolder, "/files/": join(kept, "chats"), "/pdfjs/": join(app.getAppPath(), "node_modules/pdfjs-dist"), "/": join(app.getAppPath(), "dist/page") });
  const window = createWindow();
  /** Null when there is no character to show. */
  let desktop: Desktop | null = null;
  const openChat = () => {
    if (window.isMinimized()) window.restore();
    window.show();
    window.focus();
  };
  app.on("second-instance", openChat);
  window.on("focus", () => {
    window.flashFrame(false);
    desktop?.goToChat(true);
  });
  window.on("blur", () => desktop?.goToChat(false));
  window.on("hide", () => desktop?.goToChat(false));
  let quitting = false;
  app.on("before-quit", () => (quitting = true));
  window.on("close", (event) => {
    // The character stays when the chat is closed.
    if (quitting || !desktop?.standing) return;
    event.preventDefault();
    window.hide();
  });
  window.on("closed", () => app.quit());

  let pack: Pack | null = null;
  if (!chosen) problems.push(`There is no character yet. Put a character's folder in ${charactersFolder}, then restart.`);
  else if (!characters.includes(chosen)) problems.push(`There is no character called "${chosen}" in ${charactersFolder}.`);
  else pack = readCharacter(join(charactersFolder, chosen));
  if (pack) problems.push(...pack.problems);
  const character = pack?.character;

  const name = character?.name ?? "The assistant";
  const record = (entry: object) =>
    appendFileSync(join(data, "access-log.jsonl"), `${JSON.stringify({ at: new Date().toISOString(), ...entry })}\n`);
  const access = (): Access => ({ ...whitelist.show(), folders: folders.show() });
  const changed = () => window.webContents.send("access", access());
  const folders = new Folders({
    file: join(data, "folders.json"),
    offLimits: [data, resolve(app.getAppPath(), app.isPackaged ? "." : "..")],
    record,
    changed,
  });
  const whitelist = new Whitelist({
    file: join(data, "whitelist.json"),
    carryOut,
    canChange: (path) => folders.canChange(path) || projects.canChange(path),
    record,
    changed,
  });
  for (const { problem } of [folders, whitelist]) if (problem) problems.push(problem);

  const codex: CodexOptions = {
    folder: join(data, "codex"),
    openBrowser: (url) => void shell.openExternal(url),
    config: process.env.SKINWALKER_CODEX_CONFIG,
    provider: process.env.SKINWALKER_CODEX_PROVIDER,
  };
  const brain = new CodexBrain(codex);
  app.on("will-quit", () => void brain.close());

  const projects: Projects = new Projects({
    folder: join(data, "projects"),
    open: () => chats.open.project,
    record,
    changed: () => window.webContents.send("projects", projects.show()),
    write: saveFromOutside,
    discard: (path) => shell.trashItem(path),
  });
  if (projects.problem) problems.push(projects.problem);

  const scripts = join(app.getAppPath(), "../sandbox");
  let agentSettings = readAgentSettings(settings.agents);
  /** What ChatGPT's plan offers, once Codex has said so. */
  let chatgpt: Provider = { ...CHATGPT, models: [] };
  const agents = (): Agents => ({ tasks: tasks.show(), settings: agentSettings, providers: [CLAUDE, chatgpt] });
  const tasks: Tasks = new Tasks({
    folder: join(data, "tasks"),
    settings: () => agentSettings,
    run: sandbox({ scripts, codex, command: process.env.SKINWALKER_AGENT_COMMAND?.split(" ") }),
    request: () => {
      const said = chats.open.recent(6000).filter(({ from }) => from === "user");
      return said.slice(-3).map(({ text }) => text).join("\n\n");
    },
    projects,
    project: () => chats.open.project,
    async consult(asked) {
      const other = new CodexBrain({ ...codex, reminder: "Call one tool, once." });
      other.use(brain.uses.model, brain.uses.effort);
      const late = setTimeout(() => void other.close(), 120_000);
      try {
        return await consult(other, character ?? { name, persona: "" }, asked);
      } finally {
        clearTimeout(late);
        void other.close();
      }
    },
    record,
    changed() {
      window.webContents.send("agents", agents());
      look();
    },
    write: saveFromOutside,
  });
  if (tasks.problem) problems.push(tasks.problem);
  app.on("will-quit", () => tasks.close());

  let checkIns = readCheckIns(settings.checkIns);
  const shownTodos = (): ShownTodos => ({ ...todos.show(), settings: checkIns });
  const todosChanged = () => {
    window.webContents.send("todos", shownTodos());
    desktop?.refreshMenu();
    look();
  };
  const todos: Todos = new Todos({
    file: join(data, "todos.json"),
    settings: () => checkIns,
    present: () => !["idle", "locked"].includes(powerMonitor.getSystemIdleState(AWAY)),
    changed: todosChanged,
  });
  if (todos.problem) problems.push(todos.problem);

  const memory = new Memory(kept);
  const chats: Chats = new Chats(kept, () => window.webContents.send("chats", chats.list()));
  const looker = new Looker((wanted) => window.webContents.send("look", wanted));
  /** Whether the model in use takes sound. */
  let hears = false;
  const files = new Files({ chats, hears: () => hears, look: (look) => looker.look(look) });
  const assistant = character && new Assistant(brain, memory, chats, character, [whitelist, folders, projects, tasks, todos, files]);
  let pressing = false;
  /** Tell the chat when there is something to speak up about. It picks a quiet moment. */
  const look = () => {
    const now = !!assistant?.pressing;
    if (now !== pressing) window.webContents.send("pressing", (pressing = now));
  };
  const looking = setInterval(look, LOOK_EVERY);
  window.on("closed", () => clearInterval(looking));

  const voice = new Voice({
    folder: join(app.getAppPath(), "../voice"),
    character: join(charactersFolder, chosen ?? "nobody"),
    name,
    log: join(data, "voice.log"),
    changed(status) {
      window.webContents.send("voice", status);
      desktop?.refreshMenu();
    },
  });
  app.on("will-quit", () => voice.close());
  const ears = new Ears({
    program: join(app.getAppPath(), "dist/main/listen.js"),
    folder: join(data, "speech-model"),
    files: SPEECH_MODEL,
    fetch: (url, options) => net.fetch(url, options),
    log: join(data, "microphone.log"),
    changed(status) {
      window.webContents.send("microphone", status);
      desktop?.refreshMenu();
    },
    heard: (heard) => window.webContents.send("heard", heard),
  });
  app.on("will-quit", () => ears.close());
  const useMicrophone = (on: boolean) => void ears.turn(on);
  /** Turns the reply on its way into sound, if there is a voice. */
  let narrator: Narrator | null = null;
  const show = (part: Part) => {
    window.webContents.send("part", part);
    desktop?.send("part", part);
  };
  const think = (thinking: Thinking) => window.webContents.send("thinking", thinking);
  /** Go on without a sound, from this moment. */
  const hush = () => {
    narrator?.hush();
    window.webContents.send("hush");
    desktop?.send("hush");
  };
  const useVoice = (on: boolean) => {
    if (!on) hush();
    settings.voice = on;
    save(settingsFile, settings);
    voice.turn(on);
  };

  const handle = (channel: string, act: (argument: unknown) => unknown) =>
    ipcMain.handle(channel, (event, argument) => {
      if (event.senderFrame?.origin !== PAGE) throw new Error("Not allowed.");
      return act(argument);
    });
  const shown: ShownCharacter | null = pack && {
    name,
    url: `${PAGE}/characters/${encodeURIComponent(chosen!)}/${encodeURIComponent(pack.file)}`,
    animations: pack.animations,
  };
  handle("character", () => shown);
  handle("state", async (): Promise<State> => {
    let signedIn = false;
    const found = [...problems];
    try {
      signedIn = !!process.env.SKINWALKER_CODEX_PROVIDER || (await brain.signedIn());
    } catch (error) {
      found.push((error as Error).message);
    }
    return {
      character: shown,
      problems: found,
      signedIn,
      access: access(),
      agents: agents(),
      todos: shownTodos(),
      projects: projects.show(),
      pressing: !!assistant?.pressing,
      voice: voice.status,
      microphone: ears.status,
      chats: chats.list(),
      history: chats.open.recent(SHOWN),
    };
  });
  handle("signIn", () => problemWith(brain.signIn()));
  /** Have the character say something, with their voice if it is on. */
  const answer = (start: (show: (piece: Piece) => void) => Promise<void>) => {
    // The last reply can still be heard.
    hush();
    desktop?.send("waiting", true);
    const telling = (narrator = voice.status.state === "on" ? new Narrator((words) => voice.speak(words), show) : null);
    const reply = start((piece) => (telling ? telling.add(piece) : show(piece)));
    return problemWith(reply.finally(() => telling?.end()).finally(() => desktop?.send("waiting", false)));
  };
  handle("say", (message) => {
    const { text, ...sent } = message as { text: string; pictures: unknown; files: unknown };
    if (!assistant || typeof text !== "string") return "There is nobody to talk to.";
    let added: Required<Added>;
    try {
      added = { pictures: readPictures(sent.pictures), files: readNewFiles(sent.files, MOST_FILES) };
    } catch (error) {
      return (error as Error).message;
    }
    if (!text.trim() && !added.pictures.length && !added.files.length) return "There is nothing to say.";
    return answer((show) => {
      desktop?.send("aside", null);
      return assistant.say(text.trim(), show, think, added);
    });
  });
  handle("looked", (answer) => {
    const { id, seen } = answer as { id: number; seen: Seen | string };
    looker.done(id, seen);
  });
  /** The to-dos that the character asked about last. */
  let askedAbout: string[] = [];
  handle("tellNews", async () => {
    if (!assistant?.pressing) return null;
    const { ready } = todos;
    askedAbout = ready.map(({ id }) => id);
    const problem = await answer((show) => {
      const aside: Aside | null = window.isFocused() ? null : { todos: ready.length };
      desktop?.send("aside", aside);
      if (aside) window.flashFrame(true);
      return assistant.tellNews(show, think);
    });
    if (!problem || !ready.length) return problem;
    // Without the brain, such as when the plan's limit is reached, the reminder still has to arrive. Taking the news counts it as asked.
    todos.news();
    const reminder = `To do: ${ready.map(({ title }) => title).join(", ")}.`;
    desktop?.send("part", { type: "text", text: reminder } satisfies Part);
    return `${reminder}\n${name} couldn't say it: ${problem}`;
  });
  handle("addTodo", (todo) => attempt(() => todos.add(todo as TodoChange)));
  handle("changeTodo", (choice) => {
    const { id, todo } = choice as { id: string; todo: TodoChange };
    return attempt(() => todos.change(String(id), todo));
  });
  handle("finishTodo", (choice) => {
    const { id, done } = choice as { id: string; done: boolean };
    return attempt(() => todos.finish(String(id), done === true));
  });
  handle("removeTodo", (id) => attempt(() => todos.remove(String(id))));
  handle("pauseCheckIns", (minutes) => attempt(() => todos.pause(Number(minutes))));
  handle("useCheckIns", (choice) =>
    attempt(() => {
      checkIns = settings.checkIns = readCheckIns(choice);
      save(settingsFile, settings);
      // The character is told whether they check in when a conversation begins.
      assistant?.refresh();
      todosChanged();
    }),
  );
  handle("tryCheckIn", (seconds) =>
    attempt(async () => {
      if (!assistant) throw new Error("There is nobody to check in.");
      const wait = Math.min(Math.max(Number(seconds) || 0, 0), 60);
      if (!wait) return todos.checkNow();
      if (!todos.show().list.some(({ done }) => !done)) throw new Error("Put something on the list first.");
      // The list can be empty by then.
      setTimeout(() => void attempt(() => todos.checkNow()), wait * 1000);
    }),
  );
  /** Change the chats, and say what to show if that opened another one. */
  const changeChats = async (work: () => void | Promise<void>): Promise<Shown> => {
    const before = chats.open;
    const problem = await attempt(work);
    return { chats: chats.list(), ...(problem && { problem }), ...(chats.open !== before && { history: chats.open.recent(SHOWN) }) };
  };
  const leave = (change: () => void) => {
    hush();
    return assistant ? assistant.leave(change) : change();
  };
  handle("newChat", (project) => changeChats(() => leave(() => chats.start(projects.get(String(project))?.id))));
  handle("openChat", (id) => changeChats(() => leave(() => chats.switchTo(String(id)))));
  handle("deleteChat", (id) => {
    const remove = () => chats.remove(String(id));
    return changeChats(() => (id === chats.open.id ? leave(remove) : remove()));
  });
  handle("renameChat", (choice) => {
    const { id, name } = choice as { id: string; name: string };
    return changeChats(() => chats.rename(String(id), String(name)));
  });
  handle("moveChat", (choice) => {
    const { id, project } = choice as { id: string; project: string };
    return changeChats(() => {
      chats.move(String(id), projects.get(String(project))?.id ?? "");
      assistant?.refresh();
    });
  });
  // Only the buttons on the Projects screen send these.
  handle("projects", () => projects.show());
  handle("addProject", async (name) => {
    let id = "";
    const problem = await attempt(() => (id = projects.add(String(name))));
    return problem ? { problem } : { id };
  });
  /** Change a project. The character is told about it when a conversation begins, so the next message starts one. */
  const changeProject = (work: () => unknown) =>
    attempt(async () => {
      await work();
      assistant?.refresh();
    });
  handle("changeProject", (choice) => {
    const { id, project } = choice as { id: string; project: { name: string; instructions: string } };
    return changeProject(() => projects.change(String(id), { name: String(project.name), instructions: String(project.instructions) }));
  });
  handle("removeProject", (id) =>
    changeProject(async () => {
      if (tasks.uses(String(id))) throw new Error("An agent is working on it. Stop its task under Agents first.");
      await projects.remove(String(id));
      chats.leaveProject(String(id));
    }),
  );
  handle("addProjectFiles", (choice) => {
    const { id, kind } = choice as { id: string; kind: string };
    return changeProject(async () => {
      const { filePaths } = await dialog.showOpenDialog(window, {
        title: "Choose what to copy into the project",
        buttonLabel: "Copy into project",
        properties: kind === "folder" ? ["openDirectory"] : ["openFile", "multiSelections"],
      });
      const left = filePaths.length ? projects.copy(String(id), filePaths) : 0;
      if (left) throw new Error(`${left} ${left === 1 ? "file was" : "files were"} left out: over 20 MB, or with a name that is too long or unusual. The rest is in the project.`);
    });
  });
  handle("removeProjectFile", (choice) => {
    const { id, path } = choice as { id: string; path: string };
    return changeProject(() => projects.removeFile(String(id), String(path)));
  });
  const openPath = async (path: string) => {
    const problem = await shell.openPath(path);
    if (problem) throw new Error(problem);
  };
  handle("openProjectFile", (choice) => {
    const { id, path } = choice as { id: string; path: string };
    return attempt(() => {
      const target = projects.pathOf(String(id), String(path));
      return harmless(target) ? openPath(target) : shell.showItemInFolder(target);
    });
  });
  handle("showProjectFiles", (choice) => {
    const { id, which } = choice as { id: string; which: string };
    return attempt(() => {
      const folder = projects.folderOf(String(id));
      return openPath(which === "earlier" ? projects.earlierOf(String(id)) : folder);
    });
  });
  // Only the buttons on the Access screen send these.
  handle("decide", (choice) => {
    const { id, approve } = choice as { id: string; approve: boolean };
    return attempt(() => whitelist.decide(id, approve === true));
  });
  handle("removeCommand", (name) => attempt(() => whitelist.remove(String(name))));
  handle("addFolder", () =>
    attempt(async () => {
      const { filePaths } = await dialog.showOpenDialog(window, {
        title: `Choose a folder ${name} may read`,
        buttonLabel: "Add folder",
        properties: ["openDirectory"],
      });
      if (filePaths[0]) folders.add(filePaths[0]);
    }),
  );
  handle("setFolderWrite", (choice) => {
    const { path, write } = choice as { path: string; write: boolean };
    return attempt(() => folders.setWrite(path, write === true));
  });
  handle("removeFolder", (path) => attempt(() => folders.remove(String(path))));
  // Only the buttons on the Agents screen send these.
  handle("agents", async () => {
    const models = await brain.models().catch(() => []);
    chatgpt = { ...CHATGPT, models: models.map(({ id, name, efforts }) => ({ id, name, efforts })) };
    return agents();
  });
  handle("useAgents", (choice) => {
    agentSettings = settings.agents = readAgentSettings(choice);
    save(settingsFile, settings);
    // The character is told what agents can do when a conversation begins.
    assistant?.refresh();
    tasks.next();
    return agents();
  });
  handle("signInAgents", () => attempt(() => signInToClaude(scripts)));
  handle("stopTask", (id) => attempt(() => tasks.stop(String(id))));
  handle("answerTask", (choice) => {
    const { id, text } = choice as { id: string; text: string };
    return attempt(() => tasks.answer(String(id), String(text)));
  });
  handle("removeTask", (id) => attempt(() => tasks.remove(String(id))));
  handle("showTaskFiles", (id) =>
    attempt(async () => {
      const problem = await shell.openPath(tasks.folderOf(String(id)));
      if (problem) throw new Error(problem);
    }),
  );
  // A click on a link in the chat.
  handle("followTaskLink", (link) =>
    attempt(async () => {
      const { path, how } = tasks.follow(String(link));
      if (how === "show") return shell.showItemInFolder(path);
      const problem = await shell.openPath(path);
      if (problem) throw new Error(problem);
    }),
  );
  /** Pick what the user chose if it is still offered, and the plan's default otherwise. */
  const models = async (): Promise<Models | null> => {
    const list = await brain.models().catch(() => []);
    const model = list.find((one) => one.id === settings.model) ?? list.find((one) => one.isDefault) ?? list[0];
    if (!model) return null;
    const effort = model.efforts.find((one) => one === settings.effort) ?? model.defaultEffort;
    brain.use(model.id, effort);
    ({ hears } = model);
    return { list, model: model.id, effort };
  };
  handle("models", models);
  handle("useModel", async (choice) => {
    const { model, effort } = choice as { model: string; effort: string };
    Object.assign(settings, { model: String(model), effort: String(effort) });
    save(settingsFile, settings);
    assistant?.refresh();
    return models();
  });
  handle("limits", () => brain.limits().catch(() => null));
  handle("stop", () => {
    hush();
    return assistant?.stop();
  });
  handle("useVoice", (on) => useVoice(on === true));
  handle("useMicrophone", (on) => useMicrophone(on === true));
  handle("hear", (samples) => ears.hear(samples instanceof Float32Array ? samples : null));

  const showMenu = () => Menu.setApplicationMenu(menu(settings, characters, chosen, desktop));
  if (shown)
    desktop = new Desktop({
      url: `${PAGE}/desktop.html`,
      name,
      spot: settings.desktop,
      save(spot) {
        settings.desktop = spot;
        save(settingsFile, settings);
        showMenu();
      },
      openChat,
      hasVoice: () => voice.status.state !== "off",
      useVoice,
      isListening: () => ears.status.state !== "off",
      useMicrophone,
      isPaused: () => todos.show().pausedUntil > Date.now(),
      pauseCheckIns: (minutes) => todos.pause(minutes),
      answer(answer) {
        void attempt(() => (answer === "later" ? todos.later(askedAbout, 10) : askedAbout.length === 1 && todos.finish(askedAbout[0]!)));
      },
    });
  if (settings.voice !== false && !voice.missing) voice.turn(true);
  desktop?.goToChat(window.isFocused());
  showMenu();
  await window.loadURL(`${PAGE}/index.html`);
}

const problemWith = (work: Promise<unknown>): Promise<string | null> =>
  work.then(
    () => null,
    (error: Error) => error.message,
  );

const attempt = (work: () => unknown): Promise<string | null> => problemWith((async () => work())());

function readSettings(problems: string[]): Settings {
  if (!existsSync(settingsFile)) return {};
  try {
    return JSON.parse(readFileSync(settingsFile, "utf8")) as Settings;
  } catch (error) {
    problems.push(`settings.json was ignored: ${(error as Error).message}`);
    return {};
  }
}

/** Serve the page, the character packs and the files in chats, and nothing outside those folders. */
function serve(folders: Record<string, string>): void {
  protocol.handle("app", (request) => {
    const path = decodeURIComponent(new URL(request.url).pathname);
    const prefix = Object.keys(folders).find((start) => path.startsWith(start))!;
    const folder = folders[prefix]!;
    const file = resolve(folder, path.slice(prefix.length));
    // Other files in chats are only for the main process.
    const closed = prefix === "/files/" && !SHOWN_FILES.test(file);
    if (closed || !file.startsWith(folder + sep)) return new Response(null, { status: 404 });
    const range = /^bytes=(\d+)-(\d*)$/.exec(request.headers.get("range") ?? "");
    if (range) return part(file, Number(range[1]), range[2] ? Number(range[2]) : Infinity).catch(() => new Response(null, { status: 404 }));
    return net.fetch(pathToFileURL(file).href).catch(() => new Response(null, { status: 404 }));
  });
}

/** A part of a file. A video can only be played from any point if it comes in parts. */
async function part(file: string, start: number, last: number): Promise<Response> {
  const { size } = await stat(file);
  const end = Math.min(last, size - 1);
  if (start > end) return new Response(null, { status: 416, headers: { "content-range": `bytes */${size}` } });
  return new Response(Readable.toWeb(createReadStream(file, { start, end })) as ReadableStream, {
    status: 206,
    headers: {
      "content-length": String(end - start + 1),
      "content-range": `bytes ${start}-${end}/${size}`,
      "accept-ranges": "bytes",
    },
  });
}

function createWindow(): BrowserWindow {
  const window = new BrowserWindow({
    width: 700,
    // Taller than wide, but never taller than the screen.
    height: Math.min(860, screen.getPrimaryDisplay().workAreaSize.height),
    minWidth: 480,
    minHeight: 520,
    // The menu shows when Alt is pressed.
    autoHideMenuBar: true,
    backgroundColor: "#15161b",
    title: "Skinwalker",
    webPreferences: { preload: join(app.getAppPath(), "dist/preload/index.cjs"), autoplayPolicy: "no-user-gesture-required" },
  });
  window.webContents.session.setPermissionRequestHandler((contents, permission, answer, details) => {
    // The button that copies code.
    if (permission === "clipboard-sanitized-write") return answer(contents === window.webContents);
    // Only the chat may listen, and nothing may use a camera.
    const kinds = (permission === "media" && (details as MediaAccessPermissionRequest).mediaTypes) || [];
    answer(contents === window.webContents && kinds.length > 0 && kinds.every((kind) => kind === "audio"));
  });
  return window;
}

function menu(settings: Settings, characters: string[], chosen: string | undefined, desktop: Desktop | null): Menu {
  return Menu.buildFromTemplate([
    {
      label: "Skinwalker",
      submenu: [
        {
          label: "Show on the desktop",
          type: "checkbox",
          checked: !!desktop?.wanted,
          enabled: !!desktop,
          click: () => desktop?.show(!desktop.wanted),
        },
        { label: "Open data folder", click: () => void shell.openPath(data) },
        { type: "separator" },
        {
          label: "Restart",
          click: () => {
            app.relaunch();
            app.quit();
          },
        },
        { role: "quit" },
      ],
    },
    { role: "editMenu" },
    {
      label: "Character",
      submenu: characters.map((name) => ({
        label: name,
        type: "radio" as const,
        checked: name === chosen,
        click: () => {
          save(settingsFile, { ...settings, character: name });
          app.relaunch();
          app.quit();
        },
      })),
    },
    { role: "viewMenu" },
  ]);
}
