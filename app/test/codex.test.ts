import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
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

test.each(models)("a summary of the thinking is passed on when it is asked for (%s)", async (name) => {
  const { model, brain, reply, text } = await setUp(
    [{ think: ["**Greeting**", "**Picking an app**\n\nNotepad."], call: "open_app", args: {} }, { think: ["**Wrapping up**"], say: "Done." }, { say: "Hi." }],
    {},
    name,
  );
  let thoughts = "";
  await brain.reply("hi", () => {}, (more) => (thoughts += more));
  expect(thoughts).toBe("**Greeting**\n\n**Picking an app**\n\nNotepad.\n\n**Wrapping up**");
  expect(model.requests[0].reasoning.summary).toBe("detailed");
  await reply("again");
  expect(text()).toBe("Hi.");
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

test("pictures reach the model, now and from earlier", async () => {
  const folder = mkdtempSync(join(homedir(), ".skinwalker-test-"));
  cleanup.push(async () => rmSync(folder, { recursive: true, force: true }));
  // Codex looks into the pictures, so this has to be a real one.
  const dot = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
  const file = join(folder, "dot.png");
  writeFileSync(file, dot, "base64");
  const pictures = [file, join(folder, "gone.png")];
  const { model, brain } = await setUp([{ say: "A dot." }], {
    history: [
      { from: "user", text: "", pictures },
      { from: "user", text: "", pictures: pictures.slice(1) },
    ],
  });
  await brain.reply("and this?", () => {}, undefined, pictures);
  const image = { type: "input_image", image_url: `data:image/png;base64,${dot}` };
  const said = model.requests[0].input.filter((item: any) => item.role === "user").map((item: any) => item.content);
  expect(said).toEqual([[image], [{ type: "input_text", text: "and this?" }, image]].map((one) => one.map((part) => expect.objectContaining(part))));
});

test("a tool can show the model frames and play it sound", async () => {
  const frame = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
  const header = Buffer.from("RIFF\x24\x19\0\0WAVEfmt \x10\0\0\0\x01\0\x01\0\x80\x3e\0\0\0\x7d\0\0\x02\0\x10\0data\0\x19\0\0", "latin1");
  const sound = `data:audio/wav;base64,${Buffer.concat([header, Buffer.alloc(6400)]).toString("base64")}`;
  const { model, reply } = await setUp([{ call: "open_app", args: {} }, { say: "I see." }], {
    callTool: async () => ({ ok: true, text: "Frames.", images: [frame], sound }),
  });
  await reply("watch");
  const { output } = model.requests[1].input.find((item: any) => item.type === "function_call_output");
  expect(output).toEqual([
    { type: "input_text", text: "Frames." },
    expect.objectContaining({ type: "input_image", image_url: frame }),
    { type: "input_audio", audio_url: sound },
  ]);
});

test("every model on offer takes pictures, and some take sound", async () => {
  const { brain } = await setUp([]);
  expect((await brain.models()).some(({ hears }) => hears)).toBe(true);
  const { data } = await (brain as any).request("model/list", {});
  for (const { model, inputModalities } of data) expect([model, inputModalities]).toEqual([model, expect.arrayContaining(["image"])]);
});

test("a used-up plan is explained", async () => {
  const { reply } = await setUp([{ fail: "usage_limit_reached" }]);
  await expect(reply("hi")).rejects.toThrow("ChatGPT plan's limit is used up");
});

/** Codex signed in to a stand-in for ChatGPT that gives this answer about usage. */
async function signedInTo(usage: object | null) {
  const server = createServer((request, response) => {
    if (!usage || !request.url?.endsWith("/usage")) return void response.writeHead(404).end();
    response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(usage));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  const folder = mkdtempSync(join(homedir(), ".skinwalker-test-"));
  const part = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const account = { chatgpt_account_id: "test", chatgpt_plan_type: "plus" };
  const token = [{ alg: "none" }, { exp: 4e9, "https://api.openai.com/auth": account }, {}].map(part).join(".");
  const tokens = { id_token: token, access_token: token, refresh_token: "test", account_id: "test" };
  writeFileSync(
    join(folder, "auth.json"),
    JSON.stringify({ auth_mode: "chatgpt", tokens, last_refresh: new Date().toISOString() }),
  );
  const config = `chatgpt_base_url = "http://127.0.0.1:${port}/backend-api"`;
  const brain = new CodexBrain({ folder, config, openBrowser: () => {} });
  cleanup.push(async () => {
    await brain.close();
    server.close();
    rmSync(folder, { recursive: true, force: true });
  });
  return brain;
}

const usageOf = (used_percent: number, limit_window_seconds: number, reset_at: number) => ({
  used_percent,
  limit_window_seconds,
  reset_after_seconds: 60,
  reset_at,
});

test("the plan's limits are passed on as ChatGPT gives them", async () => {
  const limit = (primary_window: object, secondary_window: object | null = null) => ({
    allowed: true,
    limit_reached: false,
    primary_window,
    secondary_window,
  });
  const brain = await signedInTo({
    plan_type: "plus",
    rate_limit: limit(usageOf(42, 18_000, 1_800_000_000), usageOf(7, 604_800, 1_800_500_000)),
    additional_rate_limits: [
      { limit_name: "Big model", metered_feature: "big", rate_limit: limit(usageOf(5, 18_000, 1_800_000_000)) },
      { limit_name: "Unused", metered_feature: "unused", rate_limit: limit(usageOf(0, 18_000, 1_800_000_000)) },
    ],
  });
  expect(await brain.limits()).toEqual([
    { minutes: 300, used: 42, resetsAt: 1_800_000_000_000 },
    { minutes: 10_080, used: 7, resetsAt: 1_800_500_000_000 },
    { name: "Big model", minutes: 300, used: 5, resetsAt: 1_800_000_000_000 },
  ]);
});

test("limits ChatGPT doesn't give are an error, not a guess", async () => {
  await expect((await signedInTo(null)).limits()).rejects.toThrow("rate limits");
});

test("API keys can't be used", async () => {
  const { brain } = await setUp([]);
  const login = (brain as any).request("account/login/start", { type: "apiKey", apiKey: "sk-test" });
  await expect(login).rejects.toThrow("API key login is disabled");
});
