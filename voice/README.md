# Voice

Lets a character speak, with [OmniVoice](https://github.com/k2-fsa/OmniVoice) on your own graphics card. The [app](../app/README.md#voice) installs it, starts it and stops it.

> **Not yet run on Windows or on a graphics card.** It has been tested with the real model on Linux, on a processor, where it is far too slow to talk with.

**The model is for non-commercial use only.** Its weights are under CC BY-NC, and the part that turns them into sound is under the Boson Higgs Audio 2 Community License. OmniVoice's code is Apache 2.0. The model is downloaded from its makers and isn't in this repository.

## Give a character a voice

A voice is two files in the character's folder:

- `voice.wav`: 3 to 10 seconds of the voice. Everything they say copies its sound and its mood.
- `voice.txt`: exactly the words in it.

To make up a new voice, describe it. This writes both files over any that are there:

```powershell
.venv\Scripts\python voice.py design ..\characters\ellen "female, young adult, low pitch, american accent"
```

Add `--seed 2`, or any other number, for another voice that fits the same words. You can combine:

| | |
| --- | --- |
| Gender | `male`, `female` |
| Age | `child`, `teenager`, `young adult`, `middle-aged`, `elderly` |
| Pitch | `very low pitch`, `low pitch`, `moderate pitch`, `high pitch`, `very high pitch` |
| Style | `whisper` |
| Accent | `american accent`, `british accent`, `australian accent`, `canadian accent`, `indian accent`, `chinese accent`, `korean accent`, `japanese accent`, `portuguese accent`, `russian accent` |

Restart the voice in the app to hear the new one. Don't copy a real person's voice without their permission. OmniVoice's terms forbid it too.

## How it works

`voice.py serve` runs as a program of its own and talks to the app through its input and output, so it opens no network port. It loads only files that are already on the PC. The model, its version and every package are pinned, and packages are checked against `requirements.txt`.

To use another engine, write a program that answers the same way. The top of `voice.py` describes it.
