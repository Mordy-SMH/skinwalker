# Builds the sandbox: a limited Windows account, a Linux system that only that account runs, and Docker inside it.
# -GpuTestOnly stops after proving that the graphics card works under the limited account.
param([switch]$GpuTestOnly)
. (Join-Path $PSScriptRoot 'Common.ps1')
Assert-Admin

# Check the PC before changing anything.
if ([Environment]::OSVersion.Version.Build -lt 22621) { throw 'This needs Windows 11, version 22H2 or newer.' }
$ErrorActionPreference = 'Continue'
$wslVersion = if (Test-Path $WslExe) { ((& $WslExe --version 2>&1 | ForEach-Object { "$_" }) -join "`n").Replace("`0", '') }
$wslCode = $LASTEXITCODE
$ErrorActionPreference = 'Stop'
if (-not $wslVersion -or $wslCode -ne 0) {
    throw "WSL is missing or too old. Run these, restart the PC, then run this again:`n  wsl --install --no-distribution`n  wsl --update"
}
if (-not (Get-CimInstance Win32_VideoController | Where-Object { $_.Name -match 'NVIDIA' })) { throw 'No NVIDIA graphics card was found.' }
$ramGB  = [int][Math]::Round((Get-CimInstance Win32_ComputerSystem).TotalPhysicalMemory / 1GB)
$freeGB = [int][Math]::Floor((New-Object IO.DriveInfo ($env:SystemDrive)).AvailableFreeSpace / 1GB)
if ($ramGB -lt 8)   { throw "This PC has $ramGB GB of memory. The sandbox needs at least 8 GB." }
if ($freeGB -lt 40) { throw "Only $freeGB GB is free on $env:SystemDrive. The sandbox needs at least 40 GB." }
$linuxGB = if ($ramGB -lt 12) { 3 } else { [int][Math]::Min(16, [Math]::Floor($ramGB / 2)) }
$cpus = [int][Math]::Max(2, [Math]::Floor([Environment]::ProcessorCount * 3 / 4))
$places = @(Get-PlacesToLock)

Say "This will:"
Say "  - create a limited Windows account called $Account, hidden from the sign-in screen"
Say "  - put Ubuntu in $SandboxDir, using up to $linuxGB GB of memory and $cpus processor threads while it runs"
if (-not $GpuTestOnly) {
    Say "  - deny that account access to these places. Your own access does not change:"
    foreach ($p in $places) { Say "      $p" }
}
Say "Remove-Sandbox.ps1 undoes all of it."
if ((Read-Host 'Type YES to go on') -cne 'YES') { Say 'Nothing was changed.'; exit 1 }

# The account gets a fresh random password on every run. Only your own Windows sign-in can decrypt the saved copy.
$random = New-Object byte[] 32
[Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($random)
$password = ConvertTo-SecureString ('Aa1!' + [Convert]::ToBase64String($random)) -AsPlainText -Force
if (Get-LocalUser $Account -ErrorAction SilentlyContinue) {
    Set-LocalUser $Account -Password $password
} else {
    New-LocalUser $Account -Password $password -PasswordNeverExpires -UserMayNotChangePassword -Description 'Runs the AI sandbox. No access to your files.' | Out-Null
}
try { Add-LocalGroupMember (Get-LocalGroup -SID 'S-1-5-32-545') -Member $Account }
catch { if ($_.FullyQualifiedErrorId -notlike 'MemberExists*') { throw } }
$hidden = 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Winlogon\SpecialAccounts\UserList'
if (-not (Test-Path $hidden)) { New-Item $hidden -Force | Out-Null }
New-ItemProperty $hidden -Name $Account -Value 0 -PropertyType DWord -Force | Out-Null
New-Item -ItemType Directory -Force (Split-Path $SecretFile) | Out-Null
[IO.File]::WriteAllText($SecretFile, (ConvertFrom-SecureString $password))

$disk = Join-Path $SandboxDir 'disk'
$downloads = Join-Path $SandboxDir 'downloads'
New-Item -ItemType Directory -Force $disk, $downloads | Out-Null
icacls.exe $disk /grant "$env:COMPUTERNAME\${Account}:(OI)(CI)F" /Q | Out-Null
if ($LASTEXITCODE -ne 0) { throw "Could not give the account its own disk folder, $disk" }

$r = Invoke-AsAccount (Join-Path $env:SystemRoot 'System32\cmd.exe') '/d /c echo HOME=%USERPROFILE%' ''
if ($r.Text -notmatch 'HOME=([^\r\n]+)') { throw "Windows would not run a program as $Account.`n$($r.Text)" }
$accountHome = $Matches[1].Trim()
if ($accountHome -notmatch [regex]::Escape($Account)) { throw "Expected the account's own user folder but got $accountHome" }
Good "the limited account works"

[IO.File]::WriteAllText((Join-Path $accountHome '.wslconfig'), @"
[wsl2]
memory=${linuxGB}GB
processors=$cpus
networkingMode=NAT
firewall=true
localhostForwarding=false
guiApplications=false
nestedVirtualization=false
"@.Replace("`r`n", "`n"))

# Ubuntu's official WSL image, checked against Ubuntu's published fingerprint.
$list = Invoke-Wsl '--list --quiet'
if (@($list.Text -split '\s+') -contains $Distro) {
    Say 'Ubuntu is already there, so it is kept.'
} else {
    $image = 'ubuntu-noble-wsl-amd64-wsl.rootfs.tar.gz'
    $base  = 'https://cloud-images.ubuntu.com/wsl/releases/noble/current'
    $local = Join-Path $downloads $image
    $sums  = Join-Path $downloads 'SHA256SUMS'
    curl.exe -sSL --fail -o $sums "$base/SHA256SUMS"
    if ($LASTEXITCODE -ne 0) { throw 'Could not download from cloud-images.ubuntu.com. Check the internet connection.' }
    $want = ((Get-Content $sums | Where-Object { $_ -match "[ *]$([regex]::Escape($image))$" }) -split '\s+')[0]
    if (-not $want) { throw 'Ubuntu''s fingerprint list does not mention the image.' }
    if (-not (Test-Path $local) -or (Get-FileHash $local -Algorithm SHA256).Hash -ne $want) {
        Say 'Downloading Ubuntu...'
        curl.exe -L --fail --progress-bar -o $local "$base/$image"
        if ($LASTEXITCODE -ne 0) { throw 'The Ubuntu download failed. Run this again.' }
        if ((Get-FileHash $local -Algorithm SHA256).Hash -ne $want) { Remove-Item $local; throw 'The download did not match Ubuntu''s fingerprint, so it was deleted. Run this again.' }
    }
    Say 'Installing Ubuntu under the limited account...'
    $r = Invoke-Wsl "--import $Distro `"$disk`" `"$local`" --version 2" 15
    if ($r.Code -ne 0) {
        throw "WSL did not install Ubuntu under the $Account account. This is the step the plan calls least proven, so please report this message:`n$($r.Text)"
    }
}
$r = Invoke-Linux (Get-WriteCommand 'wsl.conf' '/etc/wsl.conf' 644)
if ($r.Code -ne 0) { throw "Ubuntu did not start under the $Account account:`n$($r.Text)" }
Invoke-Wsl '--shutdown' | Out-Null   # only stops this account's Linux, not yours
Good 'Ubuntu runs under the limited account, with Windows drives and programs switched off'

if (-not (Test-Gpu 'The sandbox''s Linux' 'python3 -')) { throw 'Stopping here, because the sub-agents need the graphics card. Update the NVIDIA driver from nvidia.com and try again.' }
if ($GpuTestOnly) { Write-Host "`nPASSED: the graphics card works under the separate account. Run this again without -GpuTestOnly to finish the sandbox." -ForegroundColor Green; exit 0 }

Say 'Shutting the account out of your other drives and folders. A big drive can take a few minutes...'
foreach ($p in $places) {
    icacls.exe $p /deny "$env:COMPUTERNAME\${Account}:(OI)(CI)F" /C /Q | Out-Null
    if ($LASTEXITCODE -eq 0) { Good "shut out of $p" } else { Bad "could not fully shut the account out of $p. The test below shows whether it can still get in" }
}

Say 'Installing Docker, the firewall and the agent. Allow 10 to 30 minutes...'
$home4 = Get-HomeNetwork
$extra = (@($home4.PC) + @($home4.Router) | Where-Object { $_ } | Select-Object -Unique | ForEach-Object { ", $_/32" }) -join ''
$build = (Get-WriteCommand 'firewall.nft' '/etc/ellen/firewall.nft' 644 @{ '@@EXTRA_BLOCKED@@' = $extra }) +
    (Get-WriteCommand 'ellen-firewall.service' '/etc/systemd/system/ellen-firewall.service' 644) +
    (Get-WriteCommand 'docker-needs-firewall.conf' '/etc/systemd/system/docker.service.d/firewall.conf' 644) +
    (Get-WriteCommand 'daemon.json' '/etc/docker/daemon.json' 644) +
    ((@('agent-run', 'agent-task', 'agent-login') | ForEach-Object { Get-WriteCommand $_ "/usr/local/bin/$_" 755 }) -join '') +
    ((Get-ChildItem (Join-Path $LinuxDir 'agent') -File | ForEach-Object { Get-WriteCommand "agent/$($_.Name)" "/etc/ellen/agent/$($_.Name)" 644 }) -join '') +
    (Get-WriteCommand 'provision.sh' '/usr/local/sbin/ellen-provision' 755) +
    "/usr/local/sbin/ellen-provision </dev/null 2>&1"
$r = Invoke-Linux $build 60
$log = Join-Path $SandboxDir 'setup.log'
[IO.File]::WriteAllText($log, $r.Text)
if ($r.Code -ne 0 -or $r.Text -notmatch '(?m)^PROVISIONED') { throw "Some software did not install. The last lines were:`n$((($r.Text -split "`n") | Select-Object -Last 15) -join "`n")`nThe full log is $log" }
Good 'Docker, the firewall and the agent are installed'

if (-not (Test-Gpu 'A sub-agent''s container' "agent-run --gpu $TestImage python3 -")) { throw 'Docker works, but containers cannot use the graphics card.' }
& (Join-Path $PSScriptRoot 'Test-Isolation.ps1')
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

$r = Invoke-Linux '/usr/local/bin/agent-login status'
if ($r.Text -match '"loggedIn":\s*true') { Good 'the agent is signed in to Claude'; exit 0 }
Say "`nLast step: sign the agent in to your Claude plan. A new window opens with a link and tells you what to do."
& (Join-Path $PSScriptRoot 'Sign-In-Claude.ps1')
exit 0
