import { CharacterView } from "../../../character-renderer/src";
import type { Bridge } from "../bridge.ts";
import { showAccess } from "./access.ts";
import { showModels } from "./models.ts";
import { Speech } from "./speech.ts";

declare global {
  interface Window {
    skinwalker: Bridge;
  }
}

const $ = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const { skinwalker } = window;
const chat = $("#chat");
const form = $<HTMLFormElement>("#say");
const input = $<HTMLTextAreaElement>("#say textarea");
const send = $<HTMLButtonElement>("#say button");
const signIn = $("#sign-in");

const view = new CharacterView($("#stage"), { framing: "standing" });
view.lookAt("pointer");
let hasBody = false;

function bubble(kind: "user" | "character" | "problem", text = ""): HTMLParagraphElement {
  const line = document.createElement("p");
  line.className = kind;
  line.textContent = text;
  chat.append(line);
  chat.scrollTop = chat.scrollHeight;
  return line;
}

// Keep the newest message in sight when the chat gets shorter.
new ResizeObserver(() => (chat.scrollTop = chat.scrollHeight)).observe(chat);

let line: HTMLParagraphElement | null = null;
const speech = new Speech({
  text(more) {
    line ??= bubble("character");
    line.textContent = (line.textContent + more).trimStart();
    chat.scrollTop = chat.scrollHeight;
  },
  mood: (name) => hasBody && view.setExpression(name),
  mouth: (visemes) => hasBody && view.setVisemes(visemes),
});
skinwalker.onPiece((piece) => speech.add(piece));

let last = performance.now();
requestAnimationFrame(function frame(now) {
  speech.update((now - last) / 1000);
  last = now;
  requestAnimationFrame(frame);
});

let waiting = false;
form.onsubmit = async (event) => {
  event.preventDefault();
  if (waiting) {
    speech.finish();
    return void skinwalker.stop();
  }
  const text = input.value.trim();
  if (!text) return;
  input.value = "";
  speech.finish();
  bubble("user", text);
  line = bubble("character");
  waiting = true;
  send.textContent = "Stop";
  const problem = await skinwalker.say(text);
  waiting = false;
  send.textContent = "Send";
  if (!speech.talking && !line.textContent) {
    // The last words can still be on their way, and they need a bubble that is on the page.
    line.remove();
    line = null;
  }
  if (problem) bubble("problem", problem);
};
input.onkeydown = (event) => {
  if (event.key !== "Enter" || event.shiftKey || event.isComposing) return;
  event.preventDefault();
  if (!waiting) form.requestSubmit();
};

signIn.querySelector("button")!.onclick = async () => {
  const problem = await skinwalker.signIn();
  if (problem) return void bubble("problem", problem);
  signIn.hidden = true;
  form.hidden = false;
  input.focus();
  void showModels();
};

const state = await skinwalker.state();
showAccess(state.access, state.character?.name ?? "The assistant");
for (const { from, text } of state.history) bubble(from, text);
for (const problem of state.problems) bubble("problem", problem);
if (state.character) {
  document.title = state.character.name;
  input.placeholder = `Talk to ${state.character.name}`;
  signIn.hidden = state.signedIn;
  form.hidden = !state.signedIn;
  if (state.signedIn) void showModels();
  try {
    hasBody = await view.load(state.character.url);
    document.body.dataset.ready = "";
  } catch (error) {
    bubble("problem", `The 3D body didn't load. ${(error as Error).message}`);
  }
}
