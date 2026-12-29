# Proves that sub-agents cannot reach your files, this PC or the home network.
# It tries from Windows as the limited account, from a sub-agent's container, and from Linux as if a sub-agent had broken out.
. (Join-Path $PSScriptRoot 'Common.ps1')
$script:failed = 0
function Check($ok, $text) { if ($ok) { Good $text } else { Bad $text; $script:failed++ } }

# Reads the CHECK lines a Linux test printed. A test that did not finish counts as failed.
function Read-Checks($result, $name) {
    foreach ($m in [regex]::Matches($result.Text, '(?m)^CHECK (ok|FAIL) ([^\r\n]*)')) { Check ($m.Groups[1].Value -eq 'ok') $m.Groups[2].Value }
    if ($result.Text -notmatch '(?m)^CHECK-DONE') { Check $false "$name did not finish:`n$($result.Text)" }
}

$awake = 'systemctl is-system-running --wait >/dev/null'   # let the sandbox finish starting, or its firewall could look missing

$private = @(Get-UserFolders) + @(Get-PlacesToLock)
$encoded = @($private | ForEach-Object { To-Base64 $_ })

Say 'From Windows, as the limited account:'
$items = @(To-Base64 $env:SystemRoot) + $encoded
$look = ($items | ForEach-Object {
    "try { [void][IO.Directory]::GetFileSystemEntries([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('$_'))); 'OPENED $_' } catch { 'REFUSED $_' }"
}) -join "`n"
$look += "`nif ((whoami.exe /groups) -match 'S-1-5-32-544') { 'ADMIN yes' } else { 'ADMIN no' }"
$r = Invoke-AsAccount (Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe') '-NoProfile -NonInteractive -Command -' $look
Check ($r.Text -match "(?m)^OPENED $([regex]::Escape($items[0]))\s*$") "the account can open $env:SystemRoot, so the refusals below are real"
Check ($r.Text -match '(?m)^ADMIN no') 'the account is not an administrator'
foreach ($i in 0..($private.Count - 1)) {
    Check ($r.Text -match "(?m)^REFUSED $([regex]::Escape($encoded[$i]))\s*$") "the account is shut out of $($private[$i])"
}

# Open a door on this PC for the sandbox to try. Prove it is really open first.
Say 'From inside the sandbox:'
$net = Get-HomeNetwork
$listener = New-Object Net.Sockets.TcpListener ([Net.IPAddress]::Any, $ProbePort)
$listener.Start()
try {
    foreach ($ip in @('127.0.0.1') + $net.PC) {
        $c = New-Object Net.Sockets.TcpClient
        try { $c.Connect($ip, $ProbePort); $okay = $c.Connected } catch { $okay = $false } finally { $c.Close() }
        Check $okay "the test door on $ip opens from Windows itself"
    }
    # The sandbox's own way out is this PC too, so its address is added inside.
    $aim = (@("port=$ProbePort") + @($net.PC | ForEach-Object { "pc=$_" }) + @($net.Router | ForEach-Object { "router=$_" })) -join ' '
    $python = "<<'PY'`n" + (Read-LinuxFile 'isolation-test.py') + "`nPY`n"
    $gate = '$(ip -4 route show default | awk ''{print "pc=" $3; exit}'')'
    Read-Checks (Invoke-Linux "agent-run ellen-hands python3 - sub-agent $aim $gate $python" 15) 'The sub-agent''s test'
    Read-Checks (Invoke-Linux "$awake`npython3 - 'after a break-out' $aim $gate $python" 15) 'The network test after a break-out'
} finally { $listener.Stop() }
Read-Checks (Invoke-Linux ("$awake`nset -- $($encoded -join ' ')`n" + (Read-LinuxFile 'breakout-test.sh')) 5) 'The file test after a break-out'

if ($script:failed) {
    Invoke-Wsl "--terminate $Distro" | Out-Null
    Write-Host "`nNOT SAFE YET: $($script:failed) check(s) failed, so the sandbox was shut down." -ForegroundColor Red
    exit 1
}
Write-Host "`nPASSED: sub-agents have internet access and cannot reach your files, this PC or your home network." -ForegroundColor Green
exit 0
