import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

/** What the fake model does next: say something, or ask for a tool. `as` changes the raw request. It can think first, in sections of a summary. */
export type Step = ({ say: string } | { call: string; args: Record<string, unknown>; as?: object }) & { think?: string[] } | { fail: string };

/** Every tool in a request. Newer models are told in their input, older ones in `tools`. */
export function toolsIn(request: any): string[] {
  const names = (tools: any[], prefix = ""): string[] =>
    tools.flatMap((tool) => (tool.tools ? names(tool.tools, `${tool.name}.`) : `${prefix}${tool.name ?? tool.type}`));
  const added = request.input.filter((item: any) => item.type === "additional_tools");
  return names([...(request.tools ?? []), ...added.flatMap((item: any) => item.tools)]);
}

/** Stands in for OpenAI's servers, so tests see exactly what Codex would send the real model. */
export async function fakeModel(steps: Step[]) {
  const requests: any[] = [];
  const server = createServer(async (request, response) => {
    let body = "";
    for await (const chunk of request) body += chunk;
    if (request.method !== "POST") return void response.writeHead(404).end();
    requests.push(JSON.parse(body));
    const id = `r${requests.length}`;
    const step = steps.shift() ?? { say: "" };
    if ("fail" in step) {
      const error = { type: step.fail, message: step.fail };
      return void response.writeHead(429, { "content-type": "application/json" }).end(JSON.stringify({ error }));
    }
    response.writeHead(200, { "content-type": "text/event-stream" });
    const send = (type: string, data: object) =>
      response.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
    send("response.created", { response: { id } });
    if (step.think) {
      const summary = step.think.map((text) => ({ type: "summary_text", text }));
      const thought = { type: "reasoning", id: `t${id}`, summary };
      send("response.output_item.added", { output_index: 0, item: { ...thought, summary: [] } });
      summary.forEach(({ text }, summary_index) => {
        send("response.reasoning_summary_part.added", { item_id: thought.id, output_index: 0, summary_index });
        for (const delta of text.match(/.{1,5}/gs) ?? [])
          send("response.reasoning_summary_text.delta", { item_id: thought.id, output_index: 0, summary_index, delta });
      });
      send("response.output_item.done", { output_index: 0, item: thought });
    }
    const item =
      "say" in step
        ? { type: "message", id, role: "assistant", content: [{ type: "output_text", text: step.say }] }
        : { type: "function_call", id, call_id: id, name: step.call, arguments: JSON.stringify(step.args), ...step.as };
    if ("say" in step) {
      send("response.output_item.added", { output_index: 0, item: { ...item, content: [] } });
      for (const delta of step.say.match(/.{1,3}/gs) ?? [])
        send("response.output_text.delta", { item_id: id, output_index: 0, content_index: 0, delta });
    }
    send("response.output_item.done", { output_index: 0, item });
    const usage = { input_tokens: 1, output_tokens: 1, total_tokens: 2 };
    send("response.completed", { response: { id, usage } });
    response.end();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    requests,
    /** For config.toml. */
    config: [
      "[model_providers.fake]",
      'name = "fake"',
      `base_url = "http://127.0.0.1:${port}/v1"`,
      'wire_api = "responses"',
      "supports_websockets = false",
      "request_max_retries = 0",
    ].join("\n"),
    close: () => server.close(),
  };
}
