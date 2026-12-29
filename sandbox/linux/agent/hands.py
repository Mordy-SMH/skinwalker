#!/usr/bin/env python3
"""The agent's hands: runs commands and edits files in this container when the head asks, over a socket that only the two share."""
import json
import os
import signal
import socketserver
import subprocess
import tempfile

SOCKET = "/run/agent/hands.sock"
MOST = 30_000


def shorten(text):
    half = MOST // 2
    return text if len(text) <= MOST else f"{text[:half]}\n... ({len(text) - MOST} characters left out) ...\n{text[-half:]}"


def bash(command, timeout_seconds=120):
    # Into a file rather than a pipe, so a server left running in the background doesn't hold up the answer.
    with tempfile.TemporaryFile() as out:
        process = subprocess.Popen(["bash", "-lc", command], cwd="/work", stdin=subprocess.DEVNULL, stdout=out, stderr=out, start_new_session=True)
        note = ""
        try:
            code = process.wait(min(max(int(timeout_seconds), 1), 1800))
            if code:
                note = f"\n(It ended with code {code}.)"
        except subprocess.TimeoutExpired:
            os.killpg(process.pid, signal.SIGKILL)
            process.wait()
            note = f"\n(Stopped after {timeout_seconds} seconds.)"
        out.seek(0)
        return shorten(out.read().decode(errors="replace")) + note or "(It printed nothing.)"


def read_file(path, first_line=1, lines=1000):
    with open(os.path.join("/work", path), encoding="utf-8", errors="replace") as file:
        every = file.read().splitlines()
    part = every[first_line - 1 : first_line - 1 + lines]
    more = len(every) - (first_line - 1 + len(part))
    text = "\n".join(f"{number}\t{line}" for number, line in enumerate(part, first_line))
    return shorten(text) + (f"\n({more} more lines follow.)" if more > 0 else "") or "(It is empty.)"


def write_file(path, text):
    path = os.path.join("/work", path)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8", newline="") as file:
        file.write(text)
    return "Saved."


def edit_file(path, old, new, everywhere=False):
    path = os.path.join("/work", path)
    with open(path, encoding="utf-8", newline="") as file:
        text = file.read()
    count = text.count(old) if old else 0
    if count == 0:
        raise ValueError("That text isn't in the file.")
    if count > 1 and not everywhere:
        raise ValueError(f"That text is in the file {count} times. Give more of what is around it, or set everywhere.")
    with open(path, "w", encoding="utf-8", newline="") as file:
        file.write(text.replace(old, new))
    return "Saved."


TOOLS = {tool.__name__: tool for tool in (bash, read_file, write_file, edit_file)}


class Handler(socketserver.StreamRequestHandler):
    def handle(self):
        try:
            asked = json.loads(self.rfile.readline())
            answer = {"ok": True, "text": TOOLS[asked["tool"]](**asked["args"])}
        except Exception as error:
            answer = {"ok": False, "text": f"{type(error).__name__}: {error}"}
        self.wfile.write(json.dumps(answer).encode() + b"\n")


class Server(socketserver.ThreadingUnixStreamServer):
    daemon_threads = True


if __name__ == "__main__":
    os.makedirs("/work", exist_ok=True)
    Server(SOCKET, Handler).serve_forever()
