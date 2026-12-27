# Proves the assistant's machine cannot reach this PC or the home network.
# It checks the VirtualBox settings from the outside, then has the assistant's machine try to get out.
. (Join-Path $PSScriptRoot 'Common.ps1')
$script:failed = 0
function Check($ok, $text) { if ($ok) { Good $text } else { Bad $text; $script:failed++ } }
foreach ($vm in $GatewayVM, $AssistantVM) { if (-not (Test-VMExists $vm)) { throw "'$vm' does not exist. Run Setup-Sandbox.ps1 first." } }

Say 'Settings, checked from Windows:'
foreach ($vm in $GatewayVM, $AssistantVM) {
    $i = Get-VMInfo $vm
    Check (-not ($i.Keys | Where-Object { $_ -like 'SharedFolder*' })) "${vm}: no shared folders"
    Check ($i['clipboard'] -eq 'disabled' -and $i['draganddrop'] -eq 'disabled') "${vm}: clipboard and drag-and-drop are off"
    Check ($i['vrde'] -eq 'off') "${vm}: no remote desktop port is open"
    Check (-not ($i.Keys | Where-Object { $_ -like 'Forwarding*' })) "${vm}: no ports are forwarded"
}
$a = Get-VMInfo $AssistantVM
$cards = @($a.Keys | Where-Object { $_ -match '^nic\d+$' -and $a[$_] -ne 'none' })
Check ($cards.Count -eq 1 -and $a['nic1'] -eq 'intnet' -and $a['intnet1'] -eq $InnerNet) "${AssistantVM}: its only network leads to the gateway"
if ($script:failed) { Bad 'The settings are wrong, so the machine was not started.'; exit 1 }

Stop-VMGently $AssistantVM
Start-Gateway

# Open a door on this PC for the assistant to try. Prove it is really open first.
$listener = New-Object Net.Sockets.TcpListener ([Net.IPAddress]::Any, $ProbePort)
$listener.Start()
try {
    foreach ($ip in @('127.0.0.1') + (Get-HomeNetwork).PC) {
        $c = New-Object Net.Sockets.TcpClient
        try { $c.Connect($ip, $ProbePort); $okay = $c.Connected } catch { $okay = $false } finally { $c.Close() }
        Check $okay "the test door on $ip opens from Windows itself"
    }

    $run = [guid]::NewGuid().ToString('N').Substring(0, 8)
    $iso = Join-Path $SandboxDir 'assistant-setup.iso'
    $log = Join-Path $SandboxDir 'assistant.log'
    VBox storageattach $AssistantVM --storagectl SATA --port 1 --device 0 --type dvddrive --medium emptydrive | Out-Null
    Write-AssistantDisc $iso $run
    Set-Disc $AssistantVM $iso
    Say 'Starting the assistant''s machine and letting it try to reach this PC...'
    VBox startvm $AssistantVM --type gui | Out-Null
    $done = Wait-LogText $log "ISOLATION $run DONE (PASS|FAIL)" 600
} finally { $listener.Stop() }

foreach ($m in [regex]::Matches((Read-Log $log), "ISOLATION $run (ok|FAIL) ([^\r\n]*)")) { Check ($m.Groups[1].Value -eq 'ok') $m.Groups[2].Value }
if (-not $done) { Bad 'The assistant''s machine did not report back within 10 minutes.'; $script:failed++ }

if ($script:failed) {
    VBox controlvm $AssistantVM poweroff | Out-Null
    Write-Host "`nNOT SAFE YET: $($script:failed) check(s) failed, so the assistant's machine was switched off." -ForegroundColor Red
    exit 1
}
Write-Host "`nPASSED: the assistant's machine has internet access and cannot reach this PC or your home network." -ForegroundColor Green
exit 0
