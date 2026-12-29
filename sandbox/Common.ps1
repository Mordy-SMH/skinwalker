# Shared settings and helpers, written for Windows PowerShell 5.1, which every Windows 11 PC has.
$ErrorActionPreference = 'Stop'
$Account    = 'EllenSandbox'                                  # the limited Windows account the sandbox runs under
$Distro     = 'ellen-sandbox'                                 # the Linux system inside it
$TestImage  = 'python:3.13-slim'
$WslExe     = Join-Path $env:SystemRoot 'System32\wsl.exe'
$ProbePort  = 48123
$SandboxDir = Join-Path $env:ProgramData 'EllenSandbox'       # Linux disk and downloads
$SecretFile = Join-Path $env:LOCALAPPDATA 'EllenSandbox\account.txt'   # the account's password, readable only by you
$LinuxDir   = Join-Path $PSScriptRoot 'linux'
$Utf8       = New-Object Text.UTF8Encoding($false)

function Say($text)  { Write-Host $text }
function Good($text) { Write-Host "  OK    $text" -ForegroundColor Green }
function Bad($text)  { Write-Host "  FAIL  $text" -ForegroundColor Red }

function Assert-Admin {
    $me = New-Object Security.Principal.WindowsPrincipal ([Security.Principal.WindowsIdentity]::GetCurrent())
    if (-not $me.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
        throw 'This needs an administrator window. Right-click the Start button, choose "Terminal (Admin)", and run it again there.'
    }
}

function To-Base64($text) { return [Convert]::ToBase64String($Utf8.GetBytes($text)) }
function Read-LinuxFile($name) { return [IO.File]::ReadAllText((Join-Path $LinuxDir $name)).Replace("`r`n", "`n") }

# How to start a Windows program as the sandbox account, with its input and output connected to this script.
function New-AccountStart($program, $arguments) {
    if (-not (Test-Path $SecretFile)) { throw 'The sandbox account is not set up for this Windows user. Run Setup-Sandbox.ps1 first.' }
    $start = New-Object Diagnostics.ProcessStartInfo
    $start.FileName = $program
    $start.Arguments = $arguments
    $start.UserName = $Account
    $start.Domain = $env:COMPUTERNAME
    $start.Password = [IO.File]::ReadAllText($SecretFile).Trim() | ConvertTo-SecureString
    $start.LoadUserProfile = $true
    $start.WorkingDirectory = $env:SystemRoot
    $start.UseShellExecute = $false
    $start.CreateNoWindow = $true
    $start.RedirectStandardInput = $true
    $start.RedirectStandardOutput = $true
    $start.RedirectStandardError = $true
    $start.StandardOutputEncoding = $Utf8
    $start.StandardErrorEncoding = $Utf8
    return $start
}

# Runs a Windows program as the sandbox account, feeds it $inputText, and returns its exit code and output.
function Invoke-AsAccount($program, $arguments, $inputText, $minutes = 5) {
    $start = New-AccountStart $program $arguments
    $p = [Diagnostics.Process]::Start($start)
    $out = $p.StandardOutput.ReadToEndAsync()
    $err = $p.StandardError.ReadToEndAsync()
    try {
        # The first line stays empty because Windows can put an invisible marker in front of it.
        $bytes = $Utf8.GetBytes("`n$inputText`n")
        $p.StandardInput.BaseStream.Write($bytes, 0, $bytes.Length)
        $p.StandardInput.Close()
    } catch [IO.IOException] { }   # the program ended without reading; its exit code tells the story
    if (-not $p.WaitForExit([int]($minutes * 60000))) { $p.Kill(); throw "Gave up on $program after $minutes minutes." }
    $text = ($out.Result + "`n" + $err.Result).Replace("`0", '').Trim()   # wsl.exe's own messages are UTF-16
    return @{ Code = $p.ExitCode; Text = $text }
}

function Invoke-Wsl($arguments, $minutes = 5) { return Invoke-AsAccount $WslExe $arguments '' $minutes }

# Runs a bash script as root inside the sandbox's Linux.
function Invoke-Linux($script, $minutes = 5) {
    return Invoke-AsAccount $WslExe "-d $Distro -u root --cd / --exec bash -s" $script $minutes
}

# Bash that writes one of the files in the linux folder into the sandbox.
function Get-WriteCommand($name, $path, $mode, $replace = @{}) {
    $text = Read-LinuxFile $name
    foreach ($k in $replace.Keys) { $text = $text.Replace($k, $replace[$k]) }
    return "mkdir -p `"`$(dirname $path)`" && base64 -d > $path <<'B64' && chmod $mode $path || exit 1`n$(To-Base64 $text)`nB64`n"
}

# This PC's own addresses and its router.
function Get-HomeNetwork {
    $pc = @(Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.IPAddress -notmatch '^(127\.|169\.254\.)' } |
        ForEach-Object { $_.IPAddress } | Select-Object -Unique)
    $router = @(Get-NetRoute -DestinationPrefix '0.0.0.0/0' -ErrorAction SilentlyContinue | ForEach-Object { $_.NextHop } |
        Where-Object { $_ -and $_ -ne '0.0.0.0' } | Select-Object -Unique)
    return @{ PC = $pc; Router = $router }
}

# Places Windows leaves open to every account, which the sandbox account has to be shut out of:
# other drives, folders someone made at the top of the C: drive, and the shared Public folder.
function Get-PlacesToLock {
    $standard = 'Windows', 'Windows.old', 'Program Files', 'Program Files (x86)', 'ProgramData', 'Users', 'Recovery', 'PerfLogs',
        '$Recycle.Bin', 'System Volume Information', 'Config.Msi', '$WinREAgent', '$SysReset', '$Windows.~BT', '$Windows.~WS'
    $system = $env:SystemDrive
    $places = @(Get-CimInstance Win32_LogicalDisk | Where-Object { $_.DriveType -in 2, 3 -and $_.Size -and $_.DeviceID -ne $system } |
        ForEach-Object { "$($_.DeviceID)\" })
    $places += Get-ChildItem "$system\" -Directory -Force | Where-Object { $_.Name -notin $standard -and -not ($_.Attributes -band [IO.FileAttributes]::ReparsePoint) } |
        ForEach-Object { $_.FullName }
    if ($env:PUBLIC) { $places += $env:PUBLIC }
    return $places
}

# Every person's user folder on this PC, except the sandbox account's own.
function Get-UserFolders {
    $list = 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\ProfileList'
    $own = (Get-LocalUser $Account).SID.Value
    return @(Get-ChildItem $list | Where-Object { $_.PSChildName -like 'S-1-*' -and $_.PSChildName -notin 'S-1-5-18', 'S-1-5-19', 'S-1-5-20', $own } |
        ForEach-Object { [Environment]::ExpandEnvironmentVariables($_.GetValue('ProfileImagePath')) } | Where-Object { $_ })
}

function Test-Gpu($where, $command) {
    $r = Invoke-Linux ("$command <<'PY'`n" + (Read-LinuxFile 'gpu-check.py') + "`nPY`n") 5
    if ($r.Code -eq 0 -and $r.Text -match 'GPU-OK (.*)') { Good "$where can use the graphics card: $($Matches[1].Trim())"; return $true }
    Bad "$where cannot use the graphics card.`n$($r.Text)"
    return $false
}
