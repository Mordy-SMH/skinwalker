import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { CharacterView, type Framing } from "../src";

declare const __CHARACTERS__: Record<string, string>;

const $ = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const status = (text: string) => ($("#status").textContent = text);

const view = new CharacterView($("#stage"), { framing: "bust" });
const controls = new OrbitControls(view.camera, view.renderer.domElement);
controls.target = view.focus;
view.lookAt("pointer");
if (import.meta.env.DEV) Object.assign(window, { view });

function buttons(selector: string, names: string[], pick: (name: string) => void, first?: string) {
  const list = $(selector);
  list.replaceChildren(
    ...names.map((name) => {
      const button = document.createElement("button");
      button.textContent = name;
      button.setAttribute("aria-pressed", String(name === first));
      button.onclick = () => {
        for (const other of list.children) other.setAttribute("aria-pressed", "false");
        button.setAttribute("aria-pressed", "true");
        pick(name);
      };
      return button;
    }),
  );
}

async function show(name: string) {
  status(`Loading ${name}…`);
  try {
    if (!(await view.load(__CHARACTERS__[name]!))) return;
  } catch (error) {
    console.error(error);
    return status(`Couldn't load ${name}. ${error instanceof Error ? error.message : ""}`);
  }
  status("Click the character to touch them. Drag to orbit.");
  controls.update();
  view.setLight({ yaw: $<HTMLInputElement>("#light").valueAsNumber });
  view.setOutlines($<HTMLInputElement>("#outlines").checked);
  buttons("#expressions", view.expressions, (e) => view.setExpression(e), "neutral");

  if (view.clips.length) {
    const stop = "stop";
    buttons("#clips", [...view.clips, stop], (c) => (c === stop ? view.stop() : void view.play(c)));
  } else {
    const empty = document.createElement("p");
    empty.className = "empty";
    empty.textContent = "This pack has no animations yet.";
    $("#clips").replaceChildren(empty);
  }
  $("#props").replaceChildren(
    ...view.props.map((prop) => {
      const label = document.createElement("label");
      const box = document.createElement("input");
      box.type = "checkbox";
      box.onchange = () => view.showProp(prop, box.checked);
      label.append(box, ` Show ${prop}`);
      return label;
    }),
  );
}

buttons("#framing", ["full", "bust", "face", "standing"], (f) => {
  view.setFraming(f as Framing);
  controls.update();
}, "bust");
$<HTMLSelectElement>("#gaze").onchange = (event) =>
  view.lookAt((event.target as HTMLSelectElement).value as "camera" | "pointer" | "ahead");
$<HTMLInputElement>("#light").oninput = (event) =>
  view.setLight({ yaw: (event.target as HTMLInputElement).valueAsNumber });
$<HTMLInputElement>("#outlines").onchange = (event) =>
  view.setOutlines((event.target as HTMLInputElement).checked);
view.on("touch", ({ region }) => status(`Touched: ${region}`));

let audio: AudioContext | undefined;
let stopVoice = () => {};
$<HTMLInputElement>("#audio").onchange = async (event) => {
  const file = (event.target as HTMLInputElement).files?.[0];
  if (!file) return;
  stopVoice();
  audio ??= new AudioContext();
  const source = audio.createBufferSource();
  source.buffer = await audio.decodeAudioData(await file.arrayBuffer());
  source.connect(audio.destination);
  view.setVoice(source);
  source.onended = () => view.setVoice(null);
  stopVoice = () => {
    source.onended = null;
    source.stop();
  };
  source.start();
};
$("#microphone").onclick = async () => {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    stopVoice();
    audio ??= new AudioContext();
    view.setVoice(audio.createMediaStreamSource(stream));
    stopVoice = () => stream.getTracks().forEach((track) => track.stop());
    status("Say something.");
  } catch {
    status("The microphone isn't available. Check the browser's permission for this page.");
  }
};

const picker = $<HTMLSelectElement>("#character");
const names = Object.keys(__CHARACTERS__);
picker.append(...names.map((name) => new Option(name)));
picker.onchange = () => void show(picker.value);
if (names.length) void show(picker.value);
else status("No characters found. Export one into the characters folder, then restart. See README.md.");
