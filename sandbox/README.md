# Sandbox

This is where the main agent's sub-agents work. Each one gets its own Docker container, where it can run any command, install anything and use the graphics card. It cannot reach your files, your PC or your home network.

You hand out tasks and see the results [in the app](../app/README.md#agents). This folder builds the walls, proves they hold, and runs the tasks behind them.

> **Not yet fully run on a real Windows PC.** The graphics card test below has passed on one. The rest was tested on Linux, with stand-ins for Windows, the graphics card and Claude.

## Before you start

- Windows 11 (22H2 or newer), 8 GB of memory or more, 40 GB free on C:, and an NVIDIA card with a current driver.
- WSL. In an administrator window, run `wsl --install --no-distribution`, then `wsl --update`, then restart the PC.

## Set it up

Right-click the Start button, choose **Terminal (Admin)**, go to this folder with `cd`, and run the graphics card test first:

```powershell
powershell -ExecutionPolicy Bypass -File .\Setup-Sandbox.ps1 -GpuTestOnly
```

It lists what it is about to do and waits for you to type `YES`. It ends with `PASSED` in green, or says what went wrong. If it passed, build the rest:

```powershell
powershell -ExecutionPolicy Bypass -File .\Setup-Sandbox.ps1
```

That installs Docker, the firewall and Claude Code, checks that a container can use the graphics card, and runs the isolation test. Then a window opens to sign the agents in to your Claude plan: open the link it shows, approve, and paste the code back if it asks for one. You can close that window if agents will only use ChatGPT. Windows may ask whether PowerShell can accept network connections. That is the test opening a door on your PC for the sandbox to try. You can choose Cancel; the test still works.

| To | Run with `powershell -ExecutionPolicy Bypass -File` |
| --- | --- |
| Test the walls again | `.\Test-Isolation.ps1` |
| Repair or update the sandbox | `.\Setup-Sandbox.ps1` |
| Sign the agents in to Claude again | `.\Sign-In-Claude.ps1` |
| Remove everything | `.\Remove-Sandbox.ps1` |

Run setup again after you add a drive, make a new folder at the top of C:, or change networks. New drives and folders are open to the sandbox account until you do. The isolation test catches this.

## How a task runs

The app starts `Run-Agent.ps1`, which starts `linux/agent-task` as the limited account. Each task gets two containers:

- **The hands** are the computer the agent works on. It is administrator there, and can run and install anything.
- **The head** runs the unmodified Claude Code, signed in to your plan. It has no commands or files of its own: it can search the web, and ask the hands to do things.

So the sign-in is never in a container where the agent's code runs, and the app never sees it. No API key is used. With the ChatGPT plan the thinking happens in the app instead, with the sign-in it already has, and only the hands are used.

What the agent leaves in `/work` is handed to the app: at most 2000 files, 20 MB each and 100 MB together. Then both containers are deleted. A task also stops when the app closes.

An agent can also ask a question, which goes to the app. While it waits, its containers stay, and so does its turn on the graphics card. After you update the app, run `Setup-Sandbox.ps1` again, so that both know the same version of this.

## The walls

1. **The container.** A sub-agent is administrator inside its container, but an ordinary, powerless user outside it. The container has no Windows folders and no control over Docker, and it is deleted after the task.
2. **The firewall.** It sits outside the containers and allows only the public internet. Docker will not start without it.
3. **The Windows account.** Microsoft says WSL [is not a security sandbox](https://wsl.dev/technical-documentation/security/), so the whole Linux system runs under its own limited account, `EllenSandbox`. Code that breaks out of Docker and Linux still cannot open your user folder. Setup also denies that account your other drives, folders at the top of C: and the Public folder.

The isolation test tries each wall separately, including as if a sub-agent had already broken out.

## What it does not protect

- An agent has the internet, so it can send out anything in its task. Don't put secrets in one.
- Anyone who breaks out of a container could use the agents' Claude sign-in, though not your password. Sign it out in your Claude account's settings if you ever suspect that.
- Installed programs and Windows itself can be read by every account on the PC, including this one. Changing them takes administrator rights.
- Drives that are not formatted as NTFS, which includes most USB sticks, cannot be locked. The test fails while one is plugged in.
- All containers share one Linux system and your NVIDIA driver, so a flaw in either could let code out. Keep Windows, WSL and the driver updated, and do not use this to run known malware.
- After a break-out, code could switch off the firewall inside Linux and reach your home network. It still could not open your files.

## Sharing the graphics card

One sub-agent uses the card at a time, and others wait their turn. 2 GB of its memory is kept for Ellen's 3D body and Windows. The card cannot enforce that, so `agent-run` checks every two seconds and stops a job that eats into it. You can change how much in the app, under **Agents**.
