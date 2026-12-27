# Opens the sandbox. Use -Stop to shut both machines down.
param([switch]$Stop)
. (Join-Path $PSScriptRoot 'Common.ps1')
if ($Stop) {
    Stop-VMGently $AssistantVM
    Stop-VMGently $GatewayVM
    Good 'Both machines are off.'
    exit 0
}
Start-Gateway
if ((Get-VMState $AssistantVM) -ne 'running') { VBox startvm $AssistantVM --type gui | Out-Null }
Good 'The sandbox is open. The assistant''s desktop is in its own window.'
