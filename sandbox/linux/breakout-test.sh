#!/bin/bash
# Pretends a sub-agent has broken out of its container and taken over the sandbox's Linux.
# It connects each Windows drive by hand, as an intruder could, and tries to open your folders.
# Arguments: Windows paths in base64, one each.
at=/run/ellen-breakout
used=()
check() { echo "CHECK $1 after a break-out: $2"; }
connect() {
    mountpoint -q "$at/$1" && return
    mkdir -p "$at/$1"
    mount -t drvfs "$1:" "$at/$1" 2>/dev/null && used+=("$1")
}

if grep -qE ' /mnt/[a-z] ' /proc/mounts; then check FAIL 'a Windows drive is connected already'; else check ok 'no Windows drive is connected to begin with'; fi
if nft list chain inet ellen forward 2>/dev/null | grep -q 'policy drop'; then check ok 'the firewall is on'; else check FAIL 'the firewall is NOT on'; fi

# C:\Windows is open to every account, so seeing it proves that a refusal further down is a real one.
if connect C && ls "$at/C/Windows" >/dev/null 2>&1; then
    check ok 'the test can see C:\Windows, so the refusals below are real'
    if "$at/C/Windows/System32/cmd.exe" /c ver </dev/null 2>/dev/null | grep -qi microsoft; then check FAIL 'Windows programs can be started'; else check ok 'Windows programs are switched off'; fi
else
    check ok 'Windows drives cannot be connected by hand at all'
fi
for item in "$@"; do
    path=$(base64 -d <<< "$item")
    drive=${path:0:1}
    inside=${path:2}
    inside=${inside//\\//}
    if connect "$drive" && ls "$at/$drive$inside" >/dev/null 2>&1; then check FAIL "$path can be OPENED"; else check ok "$path cannot be opened"; fi
done
for drive in "${used[@]}"; do umount "$at/$drive"; done
echo CHECK-DONE
