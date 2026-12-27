# Sandbox

Two VirtualBox machines on your Windows PC:

- **Jarvis Gateway** is a small router with a firewall. It lets traffic out to the public internet and refuses anything aimed at your PC or home network.
- **Jarvis Assistant** is a Linux desktop. Its only network cable leads to the gateway. No folder, clipboard or drag-and-drop is shared with Windows.

There is no AI in it yet. This step builds the walls and proves they hold.

## Before you start

- Windows 10 or 11, at least 8 GB of memory (16 GB or more is better) and 40 GB free on the C: drive.
- VirtualBox 7. In PowerShell: `winget install Oracle.VirtualBox`

## Set it up

Open PowerShell in this folder (in File Explorer, type `powershell` in the address bar) and run:

```powershell
powershell -ExecutionPolicy Bypass -File .\Setup-Sandbox.ps1
```

It reads your PC's memory and sizes the machines to fit: half the memory for the assistant, up to 16 GB, or 3 GB on a PC with less than 12 GB. It then downloads Ubuntu (about 550 MB), builds both machines and runs the isolation test.

Windows may ask whether PowerShell can accept network connections. That is the test opening a door on your PC for the assistant to try. You can choose Cancel; the test still works.

Setup ends with `PASSED` in green, or lists what failed and switches the assistant's machine off.

## Everyday use

| To | Run with `powershell -ExecutionPolicy Bypass -File` |
| --- | --- |
| Open the sandbox | `.\Start-Sandbox.ps1` |
| Shut it down | `.\Start-Sandbox.ps1 -Stop` |
| Test the walls again | `.\Test-Isolation.ps1` (restarts the assistant's machine) |
| Erase everything and rebuild | `.\Setup-Sandbox.ps1 -Rebuild` |

Run the test again after you change networks, update VirtualBox or edit a machine's settings. The machines and logs are in `JarvisSandbox` in your user folder.

## What the test checks

1. From Windows: no shared folders, clipboard, forwarded ports or remote desktop, and the assistant's only network is the private one.
2. From inside the assistant's machine: the internet works, and nothing answers at your PC's addresses, your router or the gateway's other ports. It tries 12 common ports plus a door the script opens on your PC, after first proving from Windows that the door is open.

It does not test for flaws in VirtualBox itself, so keep VirtualBox updated. It aims at your PC and router, not every device in your home; the firewall blocks all private addresses.
