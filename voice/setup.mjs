// Installs the voice in this folder: Python with OmniVoice in .venv, and the model in model.
import { spawnSync } from "node:child_process";
import { join } from "node:path";

const at = (...path) => join(import.meta.dirname, ...path);

function run(program, ...args) {
  const { error, status } = spawnSync(program, args, { stdio: "inherit" });
  if (error?.code === "ENOENT") stop(`${program} isn't installed. Run: winget install astral-sh.uv\nThen open a new terminal and try again.`);
  if (error || status) stop("The voice wasn't installed. The lines above say why. Running this again picks up where it stopped.");
}

function stop(reason) {
  console.error(`\n${reason}`);
  process.exit(1);
}

if (process.platform !== "win32" || process.arch !== "x64") stop("The voice can only be installed on 64-bit Windows.");
const python = at(".venv", "Scripts", "python.exe");
run("uv", "venv", "--allow-existing", "--python", "3.12", at(".venv"));
run("uv", "pip", "install", "--python", python, "--require-hashes", "--only-binary", ":all:", "-r", at("requirements.txt"));
run(python, "-I", at("voice.py"), "download");
console.log("\nThe voice is installed. Start the app again to hear it.");
