# Builds the two virtual machines: the gateway, then the assistant's Linux desktop behind it.
# It does not need administrator rights and changes nothing on the PC outside VirtualBox and the JarvisSandbox folder.
param([switch]$Rebuild)
. (Join-Path $PSScriptRoot 'Common.ps1')

$existing = @($GatewayVM, $AssistantVM | Where-Object { Test-VMExists $_ })
if ($existing -and -not $Rebuild) {
    throw "Already set up ($($existing -join ', ')). Use Start-Sandbox.ps1 to open it, or add -Rebuild to erase it and start again."
}

# Size the machines from what this PC has.
$ramGB  = [int][Math]::Round((Get-CimInstance Win32_ComputerSystem).TotalPhysicalMemory / 1GB)
$cores  = [Environment]::ProcessorCount
$freeGB = [int][Math]::Floor((New-Object IO.DriveInfo ([IO.Path]::GetPathRoot($SandboxDir))).AvailableFreeSpace / 1GB)
if ($ramGB -lt 8)   { throw "This PC has $ramGB GB of memory. The sandbox needs at least 8 GB." }
if ($freeGB -lt 40) { throw "Only $freeGB GB is free on the drive. The sandbox needs at least 40 GB." }
$ramMB = [int]([Math]::Min(16, [Math]::Floor($ramGB / 2)) * 1024)
if ($ramGB -lt 12) { $ramMB = 3072 }
$cpus  = [Math]::Max(2, [Math]::Min(8, [Math]::Floor($cores / 2)))
Say "This PC: $ramGB GB memory, $cores processor threads, $freeGB GB free."
Say "Assistant's machine: $($ramMB / 1024) GB memory, $cpus processors, up to 60 GB disk. Gateway: 1 GB memory, up to 10 GB disk."
if ($ramGB -lt 16) { Say "With less than 16 GB in the PC, expect it to feel slow while the sandbox is open." }

if ($existing) {
    $answer = Read-Host "This permanently erases $($existing -join ' and ') and everything in them. Type ERASE to go on"
    if ($answer -cne 'ERASE') { Say 'Nothing was changed.'; exit 1 }
    foreach ($vm in $existing) {
        if ((Get-VMState $vm) -notin 'poweroff', 'aborted') { VBox controlvm $vm poweroff | Out-Null; Start-Sleep -Seconds 3 }
        VBox unregistervm $vm --delete | Out-Null
    }
}
New-Item -ItemType Directory -Force $SandboxDir | Out-Null

# Ubuntu's official ready-made disk, checked against Ubuntu's published fingerprint.
$image = 'noble-server-cloudimg-amd64.vmdk'
$base  = 'https://cloud-images.ubuntu.com/noble/current'
$local = Join-Path $SandboxDir $image
$sums  = Join-Path $SandboxDir 'SHA256SUMS'
curl.exe -sSL --fail -o $sums "$base/SHA256SUMS"
if ($LASTEXITCODE -ne 0) { throw 'Could not download from cloud-images.ubuntu.com. Check the internet connection.' }
$want = ((Get-Content $sums | Where-Object { $_ -match "[ *]$([regex]::Escape($image))$" }) -split '\s+')[0]
if (-not $want) { throw 'Ubuntu''s fingerprint list does not mention the disk image.' }
if (-not (Test-Path $local) -or (Get-FileHash $local -Algorithm SHA256).Hash -ne $want) {
    Say 'Downloading Ubuntu (about 550 MB)...'
    curl.exe -L --fail --progress-bar -o $local "$base/$image"
    if ($LASTEXITCODE -ne 0) { throw 'The Ubuntu download failed. Run this again.' }
    if ((Get-FileHash $local -Algorithm SHA256).Hash -ne $want) { Remove-Item $local; throw 'The download did not match Ubuntu''s fingerprint, so it was deleted. Run this again.' }
}

function New-SandboxVM($name, $memoryMB, $cpuCount, $diskGB, $iso, $log) {
    VBox createvm --name $name --ostype Ubuntu_64 --basefolder $SandboxDir --register | Out-Null
    VBox modifyvm $name --memory $memoryMB --cpus $cpuCount --ioapic on --firmware bios --boot1 disk --boot2 none --boot3 none --boot4 none `
        --graphicscontroller vmsvga --vram 64 --rtcuseutc on `
        --clipboard-mode disabled --drag-and-drop disabled --audio-enabled off --vrde off `
        --usb-ohci off --usb-ehci off --usb-xhci off --nic1 none `
        --uart1 0x3F8 4 --uart-mode1 file $log | Out-Null
    $disk = Join-Path (Join-Path $SandboxDir $name) 'disk.vdi'
    VBox clonemedium disk $local $disk --format VDI | Out-Null
    VBox closemedium disk $local | Out-Null   # otherwise VirtualBox refuses to copy the same image a second time
    VBox modifymedium disk $disk --resize ($diskGB * 1024) | Out-Null
    VBox storagectl $name --name SATA --add sata --portcount 2 --bootable on | Out-Null
    VBox storageattach $name --storagectl SATA --port 0 --device 0 --type hdd --medium $disk | Out-Null
    Set-Disc $name $iso
}

Say 'Building the gateway...'
$home4 = Get-HomeNetwork
$extra = (@($home4.PC) + @($home4.Router) | Where-Object { $_ } | Select-Object -Unique | ForEach-Object { ", $_/32" }) -join ''
$gwIso = Join-Path $SandboxDir 'gateway-setup.iso'
Write-SetupDisc $gwIso @{
    'user-data'      = (Read-GuestFile 'gateway.yaml').Replace('@@EXTRA_BLOCKED@@', $extra)
    'meta-data'      = "instance-id: jarvis-gateway-1`nlocal-hostname: gateway`n"
    'network-config' = Read-GuestFile 'gateway-network.yaml'
}
New-SandboxVM $GatewayVM 1024 1 10 $gwIso (Join-Path $SandboxDir 'gateway.log')
VBox modifyvm $GatewayVM --nic1 nat --nat-net1 10.0.2.0/24 --nat-localhostreachable1 off --mac-address1 080027770001 `
    --nic2 intnet --intnet2 $InnerNet --mac-address2 080027770002 | Out-Null
Start-Gateway
Good 'The gateway is running with its firewall on.'

Say 'Building the assistant''s machine. It installs a desktop, so allow 10 to 30 minutes...'
$asIso = Join-Path $SandboxDir 'assistant-setup.iso'
$asLog = Join-Path $SandboxDir 'assistant.log'
Write-AssistantDisc $asIso 'setup'
New-SandboxVM $AssistantVM $ramMB $cpus 60 $asIso $asLog
VBox modifyvm $AssistantVM --nic1 intnet --intnet1 $InnerNet --mac-address1 080027770003 | Out-Null
if (Test-Path $asLog) { Remove-Item $asLog }
VBox startvm $AssistantVM --type headless | Out-Null
if (-not (Wait-VMOff $AssistantVM 5400)) { throw "Setup did not finish in 90 minutes. The log is $asLog" }
if ((Read-Log $asLog) -notmatch 'ASSISTANT-INSTALLED') { throw "Some software did not install. The log is $asLog" }
Start-Sleep -Seconds 2
VBox snapshot $AssistantVM take 'Fresh install' | Out-Null
Good 'The assistant''s machine is installed, with a snapshot called "Fresh install" to go back to.'

& (Join-Path $PSScriptRoot 'Test-Isolation.ps1')
exit $LASTEXITCODE
