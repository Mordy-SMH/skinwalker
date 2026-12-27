# Sandbox

This is where Ellen's sub-agents will work. Each one gets its own Docker container, where it can run any command, install anything and use the graphics card. It cannot reach your files, your PC or your home network.

There is no AI in it yet. This step builds the walls and proves they hold.

> **Not yet run on a real Windows PC.** The Linux half has been tested, but the Windows half has not. Start with the graphics card test below, because WSL under a second Windows account is the least certain part.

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

That installs Docker and the firewall, checks that a container can use the graphics card, and runs the isolation test. Windows may ask whether PowerShell can accept network connections. That is the test opening a door on your PC for the sandbox to try. You can choose Cancel; the test still works.

| To | Run with `powershell -ExecutionPolicy Bypass -File` |
| --- | --- |
| Test the walls again | `.\Test-Isolation.ps1` |
| Repair or update the sandbox | `.\Setup-Sandbox.ps1` |
| Remove everything | `.\Remove-Sandbox.ps1` |

Run setup again after you add a drive, make a new folder at the top of C:, or change networks. New drives and folders are open to the sandbox account until you do. The isolation test catches this.

## The walls

1. **The container.** A sub-agent is administrator inside its container, but an ordinary, powerless user outside it. The container has no Windows folders and no control over Docker, and it is deleted after the job.
2. **The firewall.** It sits outside the containers and allows only the public internet. Docker will not start without it.
3. **The Windows account.** Microsoft says WSL [is not a security sandbox](https://wsl.dev/technical-documentation/security/), so the whole Linux system runs under its own limited account, `EllenSandbox`. Code that breaks out of Docker and Linux still cannot open your user folder. Setup also denies that account your other drives, folders at the top of C: and the Public folder.

The isolation test tries each wall separately, including as if a sub-agent had already broken out.

## What it does not protect

- Installed programs and Windows itself can be read by every account on the PC, including this one. Changing them takes administrator rights.
- Drives that are not formatted as NTFS, which includes most USB sticks, cannot be locked. The test fails while one is plugged in.
- All containers share one Linux system and your NVIDIA driver, so a flaw in either could let code out. Keep Windows, WSL and the driver updated, and do not use this to run known malware.
- After a break-out, code could switch off the firewall inside Linux and reach your home network. It still could not open your files.

## Sharing the graphics card

One sub-agent uses the card at a time, and others wait their turn. 2 GB of its memory is kept for Ellen's 3D body and Windows. The card cannot enforce that, so `agent-run` checks every two seconds and stops a job that eats into it. The setting is `reserve_mib` in `linux/agent-run`.
