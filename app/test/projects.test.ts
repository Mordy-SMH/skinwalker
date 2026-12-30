import { existsSync, linkSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, expect, test, vi } from "vitest";
import { Chats } from "../src/core/chats.ts";
import { Projects } from "../src/core/projects.ts";
import { DEFAULTS, Tasks, type Job, type Report } from "../src/core/tasks.ts";

const folders: string[] = [];
afterEach(() => folders.splice(0).forEach((folder) => rmSync(folder, { recursive: true })));

function setUp(settings = DEFAULTS) {
  const folder = mkdtempSync(join(tmpdir(), "skinwalker-"));
  folders.push(folder);
  let open = "";
  const options = { folder: join(folder, "projects"), open: () => open, record: vi.fn(), changed: vi.fn() };
  const projects = new Projects(options);
  const jobs: { job: Job; tell(report: Report): void }[] = [];
  const tasks = new Tasks({
    folder: join(folder, "tasks"),
    settings: () => settings,
    run: (job, tell) => (jobs.push({ job, tell }), { stop() {}, answer() {} }),
    record: vi.fn(),
    changed: vi.fn(),
    projects,
    project: () => open,
  });
  const id = projects.add("  Shark   game ");
  const at = (path: string) => join(projects.folderOf(id), path);
  const put = (path: string, text: string) => {
    mkdirSync(dirname(at(path)), { recursive: true });
    writeFileSync(at(path), text);
  };
  return {
    folder,
    projects,
    tasks,
    jobs,
    id,
    at,
    put,
    text: (path: string) => readFileSync(at(path), "utf8"),
    paths: () => projects.show()[0]!.files.map(({ path }) => path),
    enter: (project = id) => (open = project),
    again: () => new Projects(options),
    start: (more = {}) => tasks.call("start_task", { title: "step", brief: "Do it.", ...more }),
    /** The agent leaves exactly these files. */
    finish(job: number, files: Record<string, string>, ok = true, text = "Did it.") {
      for (const [path, data] of Object.entries(files)) jobs[job]!.tell({ type: "file", path, data: Buffer.from(data) });
      jobs[job]!.tell({ type: "end", ok, text });
    },
  };
}

test("a project survives a restart, and a damaged list isn't overwritten", () => {
  const { projects, id, again, folder } = setUp();
  projects.change(id, { name: "Shark game", instructions: " Use Python. " });
  expect(again().get(id)).toEqual({ id, name: "Shark game", instructions: "Use Python." });
  expect(() => projects.change(id, { name: " ", instructions: "" })).toThrow("name");
  writeFileSync(join(folder, "projects/projects.json"), '[{"id":"../..","name":"x","instructions":""}]');
  const damaged = again();
  expect(damaged.problem).toContain("damaged");
  expect(() => damaged.add("new")).toThrow("damaged");
});

test("the character knows a project only in its chats", async () => {
  const { projects, id, put, enter } = setUp();
  projects.change(id, { name: "Shark game", instructions: "Use Python." });
  put("plan.md", "Sharks.");
  expect(projects.about()).not.toContain("Use Python.");
  expect(await projects.call("read_project_file", { path: "plan.md" })).toMatchObject({ ok: false });
  enter();
  for (const part of ["Shark game", "Use Python.", "plan.md"]) expect(projects.about()).toContain(part);
  expect(await projects.call("read_project_file", { path: "plan.md" })).toEqual({ ok: true, text: "Sharks." });
});

test("a file that holds no text is refused with what works instead", async () => {
  const { projects, put, enter } = setUp();
  enter();
  put("a.pdf", "%PDF-1.7 text");
  put("a.png", "\u0089PNG\u0000");
  put("a.docx", "PK\u0003\u0004 damaged");
  for (const [path, why] of [["a.pdf", "message"], ["a.png", "message"], ["a.docx", "damaged"]])
    expect(await projects.call("read_project_file", { path })).toMatchObject({ ok: false, text: expect.stringContaining(why!) });
});

test("the character's changes keep the version before", async () => {
  const { projects, id, put, text, enter } = setUp();
  enter();
  put("src/a.txt", "old");
  expect((await projects.call("write_project_file", { path: "src/a.txt", text: "new" })).ok).toBe(true);
  expect(text("src/a.txt")).toBe("new");
  const [before] = readdirSync(projects.earlierOf(id));
  expect(readFileSync(join(projects.earlierOf(id), before!, "src/a.txt"), "utf8")).toBe("old");
});

test("nothing leads out of a project", async () => {
  const { projects, id, at, put, folder, enter, paths } = setUp();
  enter();
  const secret = join(folder, "secret");
  mkdirSync(secret);
  writeFileSync(join(secret, "key.txt"), "secret");
  put("ok.txt", "ok");
  symlinkSync(secret, at("link"));
  symlinkSync(join(secret, "key.txt"), at("key.txt"));
  linkSync(join(secret, "key.txt"), at("hard.txt"));
  expect(paths()).toEqual(["ok.txt"]);
  expect(projects.hand(id).files.map(({ path }) => path)).toEqual(["ok.txt"]);
  for (const path of ["link/key.txt", "key.txt", "hard.txt", "../projects.json", "/etc/passwd", "a/../../x", "link/new.txt", ".git/config"]) {
    expect([path, (await projects.call("read_project_file", { path })).ok]).toEqual([path, false]);
    expect([path, (await projects.call("write_project_file", { path, text: "x" })).ok]).toEqual([path, false]);
    if (path !== ".git/config") expect(() => projects.pathOf(id, path)).toThrow();
  }
  expect(readdirSync(secret)).toEqual(["key.txt"]);
  expect(readFileSync(join(secret, "key.txt"), "utf8")).toBe("secret");
});

test("adding copies, and leaves out what programs make", () => {
  const { projects, id, folder, paths, text } = setUp();
  const mine = join(folder, "mine");
  for (const path of ["src/a.js", "node_modules/b.js", ".git/config"]) {
    mkdirSync(dirname(join(mine, path)), { recursive: true });
    writeFileSync(join(mine, path), path);
  }
  expect(projects.copy(id, [mine, join(mine, "src/a.js")])).toBe(0);
  expect(paths()).toEqual(["a.js", "mine/src/a.js"]);
  writeFileSync(join(mine, "src/a.js"), "changed");
  expect(text("mine/src/a.js")).toBe("src/a.js");
  expect(() => projects.copy(id, [folder])).toThrow("own project files");
});

test("an agent gets the project, and its work goes back in", async () => {
  const { projects, tasks, jobs, id, put, start, finish, enter, paths, text } = setUp();
  projects.change(id, { name: "Shark game", instructions: "Use Python." });
  for (const path of ["a.py", "b.py", "old.py"]) put(path, "1");
  enter();
  await start();
  const { brief, files } = jobs[0]!.job;
  for (const part of ["Shark game", "Use Python.", "Do it."]) expect(brief).toContain(part);
  expect(files.map(({ path }) => path)).toEqual(["a.py", "b.py", "old.py"]);
  finish(0, { "a.py": "1", "b.py": "2", "new.py": "3" });
  expect(paths()).toEqual(["a.py", "b.py", "new.py"]);
  expect(text("b.py")).toBe("2");
  expect(tasks.show()[0]).toMatchObject({ files: ["b.py", "new.py"], project: { id, name: "Shark game" } });
  const [news] = tasks.news();
  expect(news).toContain("in the project now");
  expect(news).toContain("old.py");
  const [before] = readdirSync(projects.earlierOf(id));
  expect(readdirSync(join(projects.earlierOf(id), before!)).sort()).toEqual(["b.py", "old.py"]);
});

test("a task outside a project gets nothing of it", async () => {
  const { jobs, put, start } = setUp();
  put("a.py", "1");
  await start();
  expect(jobs[0]!.job).toMatchObject({ brief: "Do it.", files: [] });
});

test("agents on one project take turns, and others don't wait for them", async () => {
  const { projects, tasks, jobs, put, start, finish, enter, id } = setUp({ ...DEFAULTS, atOnce: 3 });
  put("a.py", "1");
  enter();
  await start();
  await start();
  enter("");
  await start({ brief: "Elsewhere." });
  expect(jobs.map(({ job }) => job.brief.includes("Elsewhere."))).toEqual([false, true]);
  expect(tasks.uses(id)).toBe(true);
  finish(0, { "a.py": "2" });
  expect(jobs[2]!.job.files).toEqual([{ path: "a.py", data: Buffer.from("2") }]);
  finish(2, { "a.py": "2" });
  expect(tasks.uses(id)).toBe(false);
  await projects.remove(id);
  expect(projects.show()).toEqual([]);
});

test("what the user changed meanwhile stays", async () => {
  const { tasks, put, start, finish, enter, text, at } = setUp();
  for (const path of ["a.py", "b.py", "c.py"]) put(path, "1");
  enter();
  await start();
  put("a.py", "mine");
  put("b.py", "mine");
  put("new.py", "mine");
  finish(0, { "a.py": "agent", "c.py": "agent", "new.py": "agent" });
  expect(["a.py", "b.py", "new.py"].map(text)).toEqual(["mine", "mine", "mine"]);
  expect(text("c.py")).toBe("agent");
  expect(existsSync(at("b.py"))).toBe(true);
  expect(tasks.show()[0]!.outcome).toContain("a.py");
});

test("files that didn't come back aren't taken for deleted ones", async () => {
  const { put, start, finish, enter, paths } = setUp();
  put("a.py", "1");
  put("b.py", "1");
  enter();
  await start();
  finish(0, {}, true, "Its computer had stopped.");
  await start();
  finish(1, { "a.py": "1" }, true, "Done.\n\n(1 files were too big or too many to hand over.)");
  await start();
  finish(2, { "a.py": "1" }, false, "Too late.");
  expect(paths()).toEqual(["a.py", "b.py"]);
});

test("unfinished work stays out, until a follow-up finishes it", async () => {
  const { tasks, jobs, put, start, finish, enter, text } = setUp();
  put("a.py", "1");
  put("b.py", "1");
  enter();
  await start();
  finish(0, { "a.py": "half", "b.py": "half" }, false, "Out of time.");
  expect(text("a.py")).toBe("1");
  put("b.py", "mine");
  // Asked for in a chat outside the project, it is still about the project.
  enter("");
  await start({ after: tasks.show()[0]!.id });
  expect(Object.fromEntries(jobs[1]!.job.files.map(({ path, data }) => [path, data.toString()]))).toEqual({ "a.py": "half", "b.py": "mine" });
  finish(1, { "a.py": "half", "b.py": "mine" });
  expect(text("a.py")).toBe("half");
  expect(text("b.py")).toBe("mine");
});

test("a chat remembers its project, and outlives it", () => {
  const { folder, id } = setUp();
  const chats = new Chats(folder);
  chats.start(id);
  expect(chats.list()).toMatchObject({ project: id, all: [] });
  chats.open.add({ from: "user", text: "hi" });
  const again = new Chats(folder);
  expect(again.list()).toMatchObject({ project: id, all: [{ project: id }] });
  again.start();
  expect(again.list().project).toBe("");
  again.leaveProject(id);
  expect(new Chats(folder).list().all).toMatchObject([{ title: "hi", project: "" }]);
});
