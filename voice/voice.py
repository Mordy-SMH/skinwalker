"""A character's voice, made by OmniVoice on the graphics card.

    voice.py download                         get the model
    voice.py design FOLDER DESCRIPTION        make up a voice for the character in FOLDER
    voice.py serve FOLDER                     speak: the app starts this and stops it

`serve` reads {"id", "text"} lines and answers with {"id", "rate", "samples"} lines, or
{"id", "error"}. Samples are 16-bit mono in base64. Before the first answer it writes
{"ready": true}, or {"error"} if it can't start.
"""

import argparse
import base64
import json
import os
import sys
from pathlib import Path

REPOSITORY = "k2-fsa/OmniVoice"
REVISION = "3fc979d1cd72492cd679c5ac2611e0d7ac047ba1"
MODEL = Path(__file__).parent / "model"
# Long enough to know a voice by, and in the tone the character will keep.
WORDS = "Okay, okay, I'm up. Let's just get this done, so I can go back to doing nothing."


def download():
    from huggingface_hub import snapshot_download

    snapshot_download(REPOSITORY, revision=REVISION, local_dir=MODEL)


def load():
    import torch
    from omnivoice import OmniVoice

    # "cpu" is for tests. It takes many times longer to say something than to hear it.
    device = os.environ.get("SKINWALKER_VOICE_DEVICE", "cuda")
    if device == "cuda" and not torch.cuda.is_available():
        raise RuntimeError("It needs an NVIDIA graphics card with an up-to-date driver.")
    return OmniVoice.from_pretrained(
        str(MODEL), device_map=device, dtype=torch.float32 if device == "cpu" else torch.float16
    )


def design(folder: Path, description: str, words: str, seed: int):
    import soundfile
    import torch

    model = load()
    torch.manual_seed(seed)
    # A little slower than usual, so that every word is clear.
    [sound] = model.generate(text=words, instruct=description, speed=0.88)
    soundfile.write(folder / "voice.wav", sound, model.sampling_rate)
    (folder / "voice.txt").write_text(f"{words}\n", encoding="utf-8")


def serve(folder: Path):
    # Libraries print to stdout, which would mix with the answers.
    answers = os.fdopen(os.dup(1), "w", encoding="utf-8")
    os.dup2(2, 1)

    def answer(message: dict):
        answers.write(json.dumps(message) + "\n")
        answers.flush()

    try:
        import numpy
        import torch

        model = load()
        words = (folder / "voice.txt").read_text(encoding="utf-8").strip()
        voice = model.create_voice_clone_prompt(str(folder / "voice.wav"), words)

        def speak(text: str) -> bytes:
            # The same words always sound the same.
            torch.manual_seed(0)
            [sound] = model.generate(text=text, voice_clone_prompt=voice, num_step=16)
            return (numpy.clip(sound, -1, 1) * 32767).astype("<i2").tobytes()

        # The first time is slow, so get it out of the way.
        speak("Okay.")
    except Exception as error:
        answer({"error": str(error)})
        raise
    answer({"ready": True})
    for line in sys.stdin.buffer:
        request = json.loads(line)
        try:
            samples = base64.b64encode(speak(request["text"])).decode()
            answer({"id": request["id"], "rate": model.sampling_rate, "samples": samples})
        except Exception as error:
            print(f"Couldn't say {request['text']!r}: {error!r}", file=sys.stderr, flush=True)
            answer({"id": request["id"], "error": str(error)})


def main():
    parser = argparse.ArgumentParser(description="A character's voice, made by OmniVoice.")
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("download", help="get the model")
    designing = commands.add_parser("design", help="make up a voice for a character")
    designing.add_argument("folder", type=Path, help="the character's folder")
    designing.add_argument("description", help='such as "female, young adult, low pitch, american accent"')
    designing.add_argument("--words", default=WORDS, help="what the sample says, for 3 to 10 seconds")
    designing.add_argument("--seed", type=int, default=1, help="another number gives another voice")
    commands.add_parser("serve", help="speak for the app").add_argument("folder", type=Path)
    chosen = parser.parse_args()
    if chosen.command == "download":
        return download()
    # Everything is on disk by now.
    os.environ["HF_HUB_OFFLINE"] = "1"
    # On NVIDIA cards, transformers would swap in faster parts from Hugging Face. They aren't on
    # disk, and some need the triton package, which PyTorch doesn't bring along on Windows.
    os.environ["USE_HUB_KERNELS"] = "NO"
    if chosen.command == "design":
        design(chosen.folder, chosen.description, chosen.words, chosen.seed)
    else:
        serve(chosen.folder)


if __name__ == "__main__":
    main()
