# Lets the app give the sandbox a task: passes lines in, and lines of JSON out as they come.
# linux/agent-task describes both. The task stops when this script's input closes or the script ends.
. (Join-Path $PSScriptRoot 'Common.ps1')
$output = [Console]::OpenStandardOutput()
function Send($line) {
    $bytes = $Utf8.GetBytes("$line`n")
    $output.Write($bytes, 0, $bytes.Length)
    $output.Flush()
}

if (-not (Test-Path $SecretFile)) {
    Send '{"type":"end","ok":false,"problem":"setup","text":"The sandbox is not set up on this PC yet."}'
    exit 0
}
$p = [Diagnostics.Process]::Start((New-AccountStart $WslExe "-d $Distro -u root --cd / --exec /usr/local/bin/agent-task"))
$errors = $p.StandardError.ReadToEndAsync()
$in = $p.StandardInput.BaseStream
$orders = New-Object IO.StreamReader ([Console]::OpenStandardInput())
$order = $orders.ReadLineAsync()
$line = $p.StandardOutput.ReadLineAsync()
$open = $true
while ($true) {
    $waiting = if ($open) { @($line, $order) } else { @($line) }
    if ([Threading.Tasks.Task]::WaitAny([Threading.Tasks.Task[]]$waiting) -eq 0) {
        if ($null -eq $line.Result) { break }
        Send $line.Result
        $line = $p.StandardOutput.ReadLineAsync()
    } elseif ($null -eq $order.Result) {
        # The app closed its end.
        $open = $false
        $in.Close()
    } else {
        $bytes = [Text.Encoding]::ASCII.GetBytes("$($order.Result)`n")
        # It can have ended just now. Its last lines still say why.
        try { $in.Write($bytes, 0, $bytes.Length); $in.Flush() } catch { }
        $order = $orders.ReadLineAsync()
    }
}
$p.WaitForExit()
if ($errors.Result) { Send $errors.Result.Replace("`0", '') }
# The read above can still be waiting, and must not keep this script open.
$output.Close()
[Environment]::Exit(0)
