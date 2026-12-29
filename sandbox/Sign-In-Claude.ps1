# Opens a window that signs the agent in to your Claude plan, through Anthropic's own sign-in.
. (Join-Path $PSScriptRoot 'Common.ps1')
$start = New-AccountStart $WslExe "-d $Distro -u root --cd / --exec /usr/local/bin/agent-login"
$start.CreateNoWindow = $false
$start.RedirectStandardInput = $false
$start.RedirectStandardOutput = $false
$start.RedirectStandardError = $false
$start.StandardOutputEncoding = $null
$start.StandardErrorEncoding = $null
[void][Diagnostics.Process]::Start($start)
