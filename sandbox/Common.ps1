# Shared settings and helpers. Works in Windows PowerShell 5.1, which every Windows 10 and 11 PC has.
$ErrorActionPreference = 'Stop'
$GatewayVM   = 'Jarvis Gateway'
$AssistantVM = 'Jarvis Assistant'
$InnerNet    = 'jarvis-net'
$ProbePort   = 48123
$SandboxDir  = Join-Path $env:USERPROFILE 'JarvisSandbox'
$GuestDir    = Join-Path $PSScriptRoot 'guest'

function Say($text)  { Write-Host $text }
function Good($text) { Write-Host "  OK    $text" -ForegroundColor Green }
function Bad($text)  { Write-Host "  FAIL  $text" -ForegroundColor Red }

function Find-VBoxManage {
    $places = @()
    if ($env:VBOX_MSI_INSTALL_PATH) { $places += Join-Path $env:VBOX_MSI_INSTALL_PATH 'VBoxManage.exe' }
    if ($env:ProgramFiles) { $places += Join-Path $env:ProgramFiles 'Oracle\VirtualBox\VBoxManage.exe' }
    foreach ($p in $places) { if (Test-Path $p) { return $p } }
    $cmd = Get-Command VBoxManage -ErrorAction SilentlyContinue
    if ($cmd) { return $cmd.Source }
    throw "VirtualBox is not installed. Install it with:  winget install Oracle.VirtualBox   then run this again."
}

# Runs VBoxManage, returns its output, and stops the script if it fails.
function VBox {
    $old = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    $out = & $script:VBoxExe @args 2>&1 | ForEach-Object { "$_" }
    $code = $LASTEXITCODE
    $ErrorActionPreference = $old
    if ($code -ne 0) { throw "VirtualBox refused: VBoxManage $($args -join ' ')`n$($out -join "`n")" }
    return $out
}

function Test-VMExists($name) {
    return [bool](@(VBox list vms) | Where-Object { $_.StartsWith("`"$name`" ") })
}

function Get-VMInfo($name) {
    $info = @{}
    foreach ($line in (VBox showvminfo $name --machinereadable)) {
        $k, $v = $line -split '=', 2
        if ($null -ne $v) { $info[$k.Trim('"')] = $v.Trim('"') }
    }
    return $info
}

function Get-VMState($name) { return (Get-VMInfo $name)['VMState'] }

function Wait-VMOff($name, $seconds) {
    $end = (Get-Date).AddSeconds($seconds)
    while ((Get-Date) -lt $end) {
        if ((Get-VMState $name) -in 'poweroff', 'aborted') { return $true }
        Start-Sleep -Seconds 3
    }
    return $false
}

function Stop-VMGently($name) {
    if ((Get-VMState $name) -in 'poweroff', 'aborted') { return }
    VBox controlvm $name acpipowerbutton | Out-Null
    if (-not (Wait-VMOff $name 90)) { throw "'$name' did not shut down. Shut it down from inside, then try again." }
    Start-Sleep -Seconds 2
}

# Reads a log that VirtualBox still has open.
function Read-Log($path) {
    if (-not (Test-Path $path)) { return '' }
    $fs = [IO.File]::Open($path, 'Open', 'Read', 'ReadWrite, Delete')
    try { return (New-Object IO.StreamReader($fs)).ReadToEnd() } finally { $fs.Dispose() }
}

function Wait-LogText($path, $pattern, $seconds) {
    $end = (Get-Date).AddSeconds($seconds)
    while ((Get-Date) -lt $end) {
        if ((Read-Log $path) -match $pattern) { return $Matches[0] }
        Start-Sleep -Seconds 3
    }
    return $null
}

# This PC's own addresses and its router, so the test knows what to aim at.
function Get-HomeNetwork {
    $pc = @(Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.IPAddress -notmatch '^(127\.|169\.254\.)' } |
        ForEach-Object { $_.IPAddress } | Select-Object -Unique)
    $router = @(Get-NetRoute -DestinationPrefix '0.0.0.0/0' -ErrorAction SilentlyContinue | ForEach-Object { $_.NextHop } |
        Where-Object { $_ -and $_ -ne '0.0.0.0' } | Select-Object -Unique)
    return @{ PC = $pc; Router = $router }
}

function Read-GuestFile($name) { return [IO.File]::ReadAllText((Join-Path $GuestDir $name)).Replace("`r`n", "`n") }

# Writes a small ISO 9660 disc labelled "cidata", which Ubuntu reads its setup from at first start.
function Write-SetupDisc($path, $files) {
    $S = 2048
    $enc = [Text.Encoding]::ASCII
    $utf8 = New-Object Text.UTF8Encoding($false)
    $items = @()
    $next = 21
    foreach ($name in ($files.Keys | Sort-Object)) {
        $bytes = $utf8.GetBytes($files[$name])
        $isoName = $name.ToUpperInvariant()
        if (-not $isoName.Contains('.')) { $isoName += '.' }
        $items += @{ Name = $enc.GetBytes("$isoName;1"); Bytes = $bytes; Sector = $next }
        $next += [Math]::Max(1, [int][Math]::Ceiling($bytes.Length / $S))
    }
    $img = New-Object byte[] ($next * $S)

    function Put16($at, $n) {
        $b = [BitConverter]::GetBytes([uint16]$n)
        $img[$at] = $b[0]; $img[$at + 1] = $b[1]; $img[$at + 2] = $b[1]; $img[$at + 3] = $b[0]
    }
    function Put32($at, $n) {
        $b = [BitConverter]::GetBytes([uint32]$n)
        for ($i = 0; $i -lt 4; $i++) { $img[$at + $i] = $b[$i]; $img[$at + 7 - $i] = $b[$i] }
    }
    function PutText($at, $len, $text) { $enc.GetBytes($text.PadRight($len)).CopyTo($img, $at) }
    function PutRecord($at, $sector, $size, $flags, [byte[]]$id) {
        $len = 33 + $id.Length
        if ($len % 2) { $len++ }
        $img[$at] = $len
        Put32 ($at + 2) $sector
        Put32 ($at + 10) $size
        $img[$at + 18] = 126; $img[$at + 19] = 1; $img[$at + 20] = 1
        $img[$at + 25] = $flags
        Put16 ($at + 28) 1
        $img[$at + 32] = $id.Length
        $id.CopyTo($img, $at + 33)
        return $len
    }

    $v = 16 * $S
    $img[$v] = 1; PutText ($v + 1) 5 'CD001'; $img[$v + 6] = 1
    PutText ($v + 8) 32 ''
    PutText ($v + 40) 32 'cidata'
    Put32 ($v + 80) $next
    Put16 ($v + 120) 1; Put16 ($v + 124) 1; Put16 ($v + 128) $S
    Put32 ($v + 132) 10
    [BitConverter]::GetBytes([uint32]18).CopyTo($img, $v + 140)
    $img[$v + 151] = 19
    [void](PutRecord ($v + 156) 20 $S 2 ([byte[]]@(0)))
    PutText ($v + 190) 623 ''
    foreach ($d in 813, 830, 847, 864) { PutText ($v + $d) 16 '0000000000000000'; $img[$v + $d + 16] = 0 }
    $img[$v + 881] = 1
    $t = 17 * $S
    $img[$t] = 255; PutText ($t + 1) 5 'CD001'; $img[$t + 6] = 1
    $img[18 * $S] = 1; $img[18 * $S + 2] = 20; $img[18 * $S + 6] = 1
    $img[19 * $S] = 1; $img[19 * $S + 5] = 20; $img[19 * $S + 7] = 1

    $at = 20 * $S
    $at += PutRecord $at 20 $S 2 ([byte[]]@(0))
    $at += PutRecord $at 20 $S 2 ([byte[]]@(1))
    foreach ($f in $items) {
        $at += PutRecord $at $f.Sector $f.Bytes.Length 0 $f.Name
        $f.Bytes.CopyTo($img, $f.Sector * $S)
    }
    [IO.File]::WriteAllBytes($path, $img)
}

function Write-AssistantDisc($path, $runId) {
    $test = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes((Read-GuestFile 'isolation-test.py')))
    $net = Get-HomeNetwork
    $probe = @("run $runId", "port $ProbePort")
    $probe += $net.PC | ForEach-Object { "pc $_" }
    $probe += $net.Router | ForEach-Object { "router $_" }
    Write-SetupDisc $path @{
        'user-data'      = (Read-GuestFile 'assistant.yaml').Replace('@@ISOLATION_TEST_B64@@', $test)
        'meta-data'      = "instance-id: jarvis-assistant-1`nlocal-hostname: assistant`n"
        'network-config' = Read-GuestFile 'assistant-network.yaml'
        'probe.txt'      = ($probe -join "`n") + "`n"
    }
}

function Set-Disc($name, $iso) {
    VBox storageattach $name --storagectl SATA --port 1 --device 0 --type dvddrive --medium emptydrive | Out-Null
    VBox storageattach $name --storagectl SATA --port 1 --device 0 --type dvddrive --medium $iso | Out-Null
}

function Start-Gateway {
    $log = Join-Path $SandboxDir 'gateway.log'
    if ((Get-VMState $GatewayVM) -eq 'running') { return }
    if (Test-Path $log) { Remove-Item $log }
    VBox startvm $GatewayVM --type headless | Out-Null
    $r = Wait-LogText $log 'GATEWAY-(READY|FAILED)' 600
    if ($r -ne 'GATEWAY-READY') { throw "The gateway did not come up with its firewall on. Its log is $log" }
}

$script:VBoxExe = Find-VBoxManage
