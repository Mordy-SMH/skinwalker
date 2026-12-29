import { mkdtempSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test } from "vitest";
import { DEFAULTS, type Job, type Report } from "../src/core/tasks.ts";
import { sandbox } from "../src/main/agents.ts";
import { fakeModel, toolsIn, type Step } from "./fake-model.ts";

const command = [process.execPath, join(import.meta.dirname, "fake-sandbox.mjs")];
const cleanup: (() => void)[] = [];
afterEach(() => cleanup.splice(0).forEach((undo) => undo()));

async function run(changes: Partial<Job>, steps: Step[] = []) {
  const model = await fakeModel(steps);
  const folder = mkdtempSync(join(homedir(), ".skinwalker-test-"));
  cleanup.push(model.close, () => rmSync(folder, { recursive: true, force: true, maxRetries: 5 }));
  const reports: Report[] = [];
  const runner = sandbox({ scripts: "", command, codex: { folder, openBrowser: () => {}, config: model.config, provider: "fake" } });
  await new Promise<void>((resolve) =>
    runner({ ...DEFAULTS, id: "12345678", brief: "it", ...changes }, (report) => {
      reports.push(report);
      if (report.type === "end") resolve();
    }),
  );
  return { reports, requests: model.requests, end: reports.at(-1) };
}

test("Claude gets the job, and its files come back", async () => {
  const { reports, requests } = await run({ model: "opus", effort: "high" });
  expect(reports).toEqual([
    { type: "step", text: "Thinking it through" },
    { type: "file", path: "a.txt", data: Buffer.from("hi") },
    { type: "end", ok: true, text: "Did it with opus, high, 60." },
  ]);
  expect(requests).toEqual([]);
});

test("ChatGPT gets the sandbox's computer and nothing else", async () => {
  const { requests, end } = await run({ provider: "chatgpt" }, [{ call: "bash", args: { command: "make" } }, { say: "I made it." }]);
  expect(end).toEqual({ type: "end", ok: true, text: "I made it." });
  expect(toolsIn(requests[0]).map((tool) => tool.replace("functions.", ""))).toEqual(["bash"]);
  expect(JSON.stringify(requests[1])).toContain("ran make");
  expect(JSON.stringify(requests)).not.toContain("Stay in character");
});

test("a failing model ends the task", async () => {
  expect((await run({ provider: "chatgpt" }, [{ fail: "usage_limit_reached" }])).end).toMatchObject({ ok: false });
});

test("says why when the sandbox stops by itself", async () => {
  expect((await run({ brief: "crash" })).end).toMatchObject({ ok: false, text: expect.stringContaining("it broke") });
});
