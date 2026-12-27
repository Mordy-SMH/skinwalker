import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test, vi } from "vitest";
import type { Session } from "../src/core/brain.ts";
import { CodexBrain } from "../src/main/codex.ts";
import { fakeModel, toolsIn, type Step } from "./fake-model.ts";

const session: Session = {
  instructions: "You are Pip.",
  tools: [{ name: "open_app", description: "Open an app.", parameters: { type: "object", properties: {} } }],
  history: [],
  callTool: async () => ({ ok: true, text: "Opened." }),
};

const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const undo of cleanup.splice(0)) await undo();
});

async function setUp(steps: Step[], changes: Partial<Session> = {}, name?: string) {
  const model = await fakeModel(steps);
  // Codex refuses to run from the system's temporary folder.
  const folder = mkdtempSync(join(homedir(), ".skinwalker-test-"));
  const brain = new CodexBrain({ folder, config: model.config, provider: "fake", openBrowser: () => {} });
  cleanup.push(async () => {
    await brain.close();
    model.close();
    rmSync(folder, { recursive: true, force: true });
  });
  brain.use(name);
  const callTool = vi.fn(async () => ({ ok: true, text: "Opened." }));
  await brain.begin({ ...session, callTool, ...changes });
  let text = "";
  const reply = (message: string) => brain.reply(message, (more) => (text += more));
  return { model, folder, brain, callTool, reply, text: () => text };
}

// Codex describes tools to newer and older models in different ways. No name means the plan's default model.
const models = [undefined, "gpt-6-luna", "gpt-5.5"];

test.each(models)("the model is given our tools and nothing else (%s)", async (name) => {
  const { model, reply, text } = await setUp([{ say: "Hello there." }], {}, name);
  await reply("hi");
  expect(text()).toBe("Hello there.");
  expect(toolsIn(model.requests[0]).map((tool) => tool.replace("functions.", ""))).toEqual(["open_app"]);
});

test.each(models)("a model that asks for Codex's own tools anyway gets nothing (%s)", async (name) => {
  const file = "forged.txt";
  const command = `echo x > ${file}`;
  const args = { cmd: command, command, input: command, code: command };
  const patch = `*** Begin Patch\n*** Add File: ${file}\n+x\n*** End Patch`;
  const forged = ["exec_command", "shell", "shell_command", "write_stdin", "exec", "js_repl", "spawn_agent"];
  const steps: Step[] = [
    ...forged.map((call) => ({ call, args })),
    ...forged.map((call) => ({ call, args, as: { namespace: "functions" } })),
    { call: "apply_patch", args: {}, as: { type: "custom_tool_call", input: patch } },
    { call: "exec", args: {}, as: { type: "custom_tool_call", input: `await tools.exec_command({ cmd: "${command}" })` } },
    { say: "Oh well." },
    // Codex drops this one and ends the turn, so it comes last.
    {
      call: "local_shell",
      args: {},
      as: {
        type: "local_shell_call",
        status: "completed",
        action: { type: "exec", command: ["sh", "-c", command], env: {} },
      },
    },
  ];
  const { model, folder, callTool, reply, text } = await setUp([...steps], {}, name);
  await reply("hi");
  expect(text()).toBe("Oh well.");
  await reply("again");
  expect(model.requests).toHaveLength(steps.length);
  expect(callTool).not.toHaveBeenCalled();
  expect(existsSync(join(folder, file))).toBe(false);
});

test("every model and effort on offer gets our tools and nothing else", async () => {
  const { model, brain, reply } = await setUp([]);
  const offered = await brain.models();
  expect(offered.filter((one) => one.isDefault)).toHaveLength(1);
  for (const { id, efforts, defaultEffort } of offered) {
    expect(efforts).toContain(defaultEffort);
    for (const effort of efforts) {
      brain.use(id, effort);
      await brain.begin({ ...session, history: [] });
      await reply("hi");
      const sent = model.requests.at(-1);
      expect([sent.model, sent.reasoning.effort]).toEqual([id, effort]);
      expect(toolsIn(sent).map((tool) => tool.replace("functions.", ""))).toEqual(["open_app"]);
    }
  }
}, 60_000);

test.each([{}, { namespace: "functions" }])("tool calls reach the session and their results reach the model (%o)", async (as) => {
  const { model, callTool, reply, text } = await setUp([
    { say: "Fine." },
    { call: "open_app", args: { app: "notepad" }, as },
    { say: "There." },
  ]);
  await reply("hi");
  await reply("open notepad");
  expect(callTool).toHaveBeenCalledWith("open_app", { app: "notepad" });
  expect(JSON.stringify(model.requests[2].input)).toContain("Opened.");
  expect(text()).toBe("Fine.There.");
});

test("earlier messages are handed over", async () => {
  const { model, reply } = await setUp([{ say: "Yes." }], {
    history: [
      { from: "user", text: "I like tea." },
      { from: "character", text: "Noted." },
    ],
  });
  await reply("remember?");
  const said = model.requests[0].input.map((item: any) => `${item.role}: ${item.content?.[0].text}`);
  expect(said.slice(-3)).toEqual(["user: I like tea.", "assistant: Noted.", "user: remember?"]);
});

test("a used-up plan is explained", async () => {
  const { reply } = await setUp([{ fail: "usage_limit_reached" }]);
  await expect(reply("hi")).rejects.toThrow("ChatGPT plan's limit is used up");
});

test("API keys can't be used", async () => {
  const { brain } = await setUp([]);
  const login = (brain as any).request("account/login/start", { type: "apiKey", apiKey: "sk-test" });
  await expect(login).rejects.toThrow("API key login is disabled");
});
