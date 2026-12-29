import type { VoiceStatus } from "../main/voice.ts";

/** Milliseconds until the screen goes away whatever happens, so that nothing that hangs can lock the user out. */
const LONGEST = 45_000;
const VOICE: Record<VoiceStatus["state"], string> = { off: "Off", starting: "Warming up…", on: "Ready" };

const screen = document.querySelector<HTMLElement>("#loading")!;
const behind = document.querySelectorAll<HTMLElement>("[inert]");
let open = true;

/** Say how far a part of the app is. */
export function progress(part: "brain" | "body", text: string): void {
  screen.querySelector(`[data-part=${part}]`)!.textContent = text;
}

/** The voice can take far longer than the rest, so nobody waits for it. */
export function voiceProgress({ state }: VoiceStatus): void {
  screen.querySelector("[data-part=voice]")!.textContent = VOICE[state];
}

const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));

/** Uncover the app, once it has been drawn. */
export async function loaded(): Promise<void> {
  // The first frame with a new body is slow. The one after it comes when that is on screen.
  await frame();
  await frame();
  uncover();
}

function uncover(): void {
  if (!open) return;
  open = false;
  clearTimeout(limit);
  for (const element of behind) element.inert = false;
  document.querySelector<HTMLElement>("#say textarea")!.focus();
  screen.classList.add("over");
  setTimeout(() => screen.remove(), 500);
}

const limit = setTimeout(uncover, LONGEST);
