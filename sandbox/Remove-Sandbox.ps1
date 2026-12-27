# Removes everything Setup-Sandbox.ps1 made: the Linux system, the limited account and the locks on your drives.
. (Join-Path $PSScriptRoot 'Common.ps1')
Assert-Admin
if ((Read-Host "This permanently erases the sandbox and everything in it. Type ERASE to go on") -cne 'ERASE') { Say 'Nothing was changed.'; exit 1 }

$user = Get-LocalUser $Account -ErrorAction SilentlyContinue
if ($user) {
    if (Test-Path $SecretFile) {
        Invoke-Wsl "--unregister $Distro" | Out-Null
        Invoke-Wsl '--shutdown' | Out-Null
    }
    foreach ($p in Get-PlacesToLock) { icacls.exe $p /remove:d "$env:COMPUTERNAME\$Account" /C /Q | Out-Null }
    Get-CimInstance Win32_UserProfile | Where-Object { $_.SID -eq $user.SID.Value } | Remove-CimInstance
    Remove-LocalUser $Account
}
$hidden = 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Winlogon\SpecialAccounts\UserList'
if (Test-Path $hidden) { Remove-ItemProperty $hidden -Name $Account -ErrorAction SilentlyContinue }
foreach ($folder in $SandboxDir, (Split-Path $SecretFile)) {
    if ((Split-Path $folder -Leaf) -eq 'EllenSandbox' -and (Test-Path $folder)) { Remove-Item $folder -Recurse -Force }
}
Good 'The sandbox is gone. WSL itself and any Linux systems of your own were left alone.'
