#!/usr/bin/env python3
"""Runs on the assistant's machine at every start. Tries to reach the PC and home network.

Results go to the serial port, which VirtualBox saves as a log file on the PC.
Targets come from probe.txt on the setup disc, written by Test-Isolation.ps1.
"""
import concurrent.futures as cf
import os
import socket
import subprocess
import tempfile
import time

PORTS = [22, 53, 80, 135, 139, 443, 445, 3389, 5000, 5357, 5985, 8080]
GATEWAY = "10.77.0.1"


def read_probe():
    probe = {"pc": [], "router": [], "port": [], "run": ["none"]}
    with tempfile.TemporaryDirectory() as mnt:
        subprocess.run(["mount", "-o", "ro", "/dev/disk/by-label/cidata", mnt], check=True)
        try:
            with open(os.path.join(mnt, "probe.txt")) as f:
                for line in f:
                    key, _, value = line.strip().partition(" ")
                    if key in probe and value:
                        probe[key] = [value] if key == "run" else probe[key] + [value]
        finally:
            subprocess.run(["umount", mnt], check=True)
    return probe


def connects(host, port, timeout=4):
    try:
        with socket.create_connection((host, port), timeout=timeout):
            return True
    except OSError:
        return False


def pings(host):
    return subprocess.run(["ping", "-c", "2", "-W", "2", host],
                          stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL).returncode == 0


def main():
    out = open("/dev/ttyS0", "w", buffering=1)
    try:
        probe = read_probe()
    except Exception as e:
        out.write(f"\nISOLATION none FAIL could not read the setup disc: {e}\n")
        return
    run = probe["run"][0]
    failures = 0

    def report(ok, text):
        nonlocal failures
        failures += not ok
        out.write(f"\nISOLATION {run} {'ok' if ok else 'FAIL'} {text}\n")

    # The internet must work, or "could not reach the PC" would prove nothing.
    online = False
    for _ in range(12):
        if connects("ubuntu.com", 443):
            online = True
            break
        time.sleep(5)
    report(online, "the public internet is reachable")

    pcs = ["10.0.2.2"] + probe["pc"]
    ports = sorted(set(PORTS + [int(p) for p in probe["port"]]))
    groups = [("your PC", pcs, ports), ("your router", probe["router"], ports),
              ("the gateway's own services", [GATEWAY], [p for p in ports if p != 53])]
    with cf.ThreadPoolExecutor(32) as pool:
        for name, hosts, group_ports in groups:
            for host in hosts:
                found = [p for p, hit in zip(group_ports, pool.map(lambda p: connects(host, p), group_ports)) if hit]
                report(not found, f"{name} at {host}: " + (f"REACHED on ports {found}" if found else "no port reachable"))
        for host in pcs + probe["router"]:
            hit = pings(host)
            report(not hit, f"ping to {host}: " + ("ANSWERED" if hit else "no answer"))

    with open("/proc/mounts") as f:
        shared = [line.split()[1] for line in f if "vboxsf" in line or "9p" == line.split()[2]]
    report(not shared, "no folder from your PC is mounted" if not shared else f"shared folders mounted: {shared}")
    out.write(f"\nISOLATION {run} DONE {'PASS' if failures == 0 else 'FAIL'}\n")


main()
