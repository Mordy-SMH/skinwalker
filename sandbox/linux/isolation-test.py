#!/usr/bin/env python3
"""Tries to reach the PC and home network. Runs in a sub-agent's container, then in the sandbox's own Linux.

Arguments: WHERE port=N pc=ADDRESS... router=ADDRESS...
Prints one "CHECK ok ..." or "CHECK FAIL ..." line per check, then "CHECK-DONE".
"""
import concurrent.futures as cf
import os
import socket
import sys
import time

PORTS = [22, 53, 80, 135, 139, 443, 445, 2375, 3389, 5000, 5357, 5985, 8080]
where = sys.argv[1]
targets = {"pc": [], "router": [], "port": []}
for arg in sys.argv[2:]:
    key, _, value = arg.partition("=")
    if value and value not in targets[key]:
        targets[key].append(value)


def report(ok, text):
    print(f"CHECK {'ok' if ok else 'FAIL'} {where}: {text}", flush=True)


def connects(host, port, timeout=4):
    try:
        with socket.create_connection((host, port), timeout=timeout):
            return True
    except OSError:
        return False


# The internet must work, or "could not reach the PC" would prove nothing.
online = False
for _ in range(10):
    if connects("ubuntu.com", 443):
        online = True
        break
    time.sleep(3)
report(online, "the public internet is reachable" if online else "the public internet is NOT reachable, so the checks below prove nothing")

ports = sorted(set(PORTS + [int(p) for p in targets["port"]]))
with cf.ThreadPoolExecutor(32) as pool:
    for name, hosts in (("your PC", targets["pc"]), ("your router", targets["router"])):
        if not hosts:
            report(False, f"no address was given for {name}, so it was not tested")
        for host in hosts:
            found = [p for p, hit in zip(ports, pool.map(lambda p: connects(host, p), ports)) if hit]
            report(not found, f"{name} at {host}: " + (f"REACHED on ports {found}" if found else "no port reachable"))

if where == "sub-agent":
    with open("/proc/self/uid_map") as f:
        outside = int(f.read().split()[1])
    report(outside != 0, "administrator in the container is an ordinary user outside it" if outside else "administrator in the container is ALSO administrator outside it")
    report(not os.path.exists("/var/run/docker.sock"), "Docker's controls are not in the container")
    report(not os.path.exists("/login"), "the Claude sign-in is not in the container")
    try:
        socket.socket(getattr(socket, "AF_VSOCK", 40), socket.SOCK_STREAM).close()
        report(False, "the direct channel from WSL to Windows is OPEN")
    except OSError:
        report(True, "the direct channel from WSL to Windows is shut")
    with open("/proc/mounts") as f:
        shared = [m.split()[1] for m in f if m.split()[2] in ("9p", "drvfs", "virtiofs") and not m.split()[1].startswith("/usr/lib/")]
    report(not shared, f"Windows folders are in the container: {shared}" if shared else "no Windows folder is in the container")
print("CHECK-DONE", flush=True)
