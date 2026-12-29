import type { Access } from "../bridge.ts";
import type { Folder } from "../core/folders.ts";
import type { Command, Request } from "../core/whitelist.ts";
import { act, element, row } from "./cards.ts";
import { panel } from "./panels.ts";

const $ = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const { skinwalker } = window;
const waiting = $<HTMLButtonElement>("#waiting");

/** Programs that do whatever their arguments say, so approving one means approving a script. */
const RUNS_SCRIPTS =
  /\\(powershell|pwsh|cmd|wscript|cscript|mshta|rundll32|regsvr32|msiexec|wsl|bash|python\w*|node|reg|schtasks|wmic)\.exe$/i;

/** What will really happen, spelled out by the app rather than by the character. */
function exactly({ action }: Command): HTMLElement[] {
  if ("open" in action) return [element("p", "label", "Opens this link:"), element("pre", "", action.open)];
  const [program, ...args] = action.run;
  const parts = [element("p", "label", "Runs this program:"), element("pre", "", program!)];
  if (args.length)
    parts.push(
      element("p", "label", "With these arguments, one per line:"),
      element("pre", "", args.map((arg) => arg || "(empty)").join("\n")),
    );
  if (RUNS_SCRIPTS.test(program!))
    parts.push(element("p", "warning", "This program can do almost anything its arguments tell it to. Approve it only if you understand them all."));
  parts.push(element("p", "label", "The folder list doesn't limit this. Once it runs, it can reach any file you can."));
  return parts;
}

function card(command: Command, extra: HTMLElement[], buttons: HTMLElement[]): HTMLElement {
  const made = document.createElement("article");
  made.append(element("strong", "", command.name), ...extra, ...exactly(command), row(...buttons));
  return made;
}

function folderCard({ path, write }: Folder): HTMLElement {
  const made = document.createElement("article");
  const buttons = row(
    act(write ? "Make read-only" : "Allow changes", "quiet", () => skinwalker.setFolderWrite(path, !write)),
    act("Remove", "quiet", () => skinwalker.removeFolder(path)),
  );
  made.append(element("pre", "", path), element("p", "label", write ? "Can read and change files" : "Read-only"), buttons);
  return made;
}

function draw({ approved, requests, folders }: Access, name: string): void {
  waiting.hidden = !requests.length;
  waiting.textContent =
    requests.length === 1 ? `${name} wants a new command. Review it` : `${name} wants ${requests.length} new commands. Review them`;
  const asked = (request: Request) =>
    card(
      request,
      [element("p", "", `${name} says: ${request.description}`), element("p", "", `Why: ${request.why}`)],
      [
        act("Add to whitelist", "", () => skinwalker.decide(request.id, true)),
        act("Decline", "quiet", () => skinwalker.decide(request.id, false)),
      ],
    );
  const listed = (command: Command) =>
    card(
      command,
      [element("p", "", command.description)],
      [act("Remove", "quiet", () => skinwalker.removeCommand(command.name))],
    );
  $("#requests").replaceChildren(...(requests.length ? requests.map(asked) : [element("p", "empty", "No requests.")]));
  $("#folders").replaceChildren(
    ...(folders.length ? folders.map(folderCard) : [element("p", "empty", `Empty, so ${name} can't see any files.`)]),
  );
  $("#approved").replaceChildren(
    ...(approved.length ? approved.map(listed) : [element("p", "empty", `Empty, so ${name} can't run anything.`)]),
  );
}

export function showAccess(access: Access, name: string): void {
  waiting.onclick = panel($("#show-access"), $("#access"));
  const add = $<HTMLButtonElement>("#add-folder");
  add.onclick = async () => {
    add.disabled = true;
    const problem = await skinwalker.addFolder();
    if (problem) $("#folders").append(element("p", "warning", problem));
    add.disabled = false;
  };
  draw(access, name);
  skinwalker.onAccess((changed) => draw(changed, name));
}
