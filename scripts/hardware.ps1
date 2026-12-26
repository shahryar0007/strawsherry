# Prints this PC's graphics card, memory, drives and current graphics memory users as JSON. Changes nothing.
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object Text.UTF8Encoding $false

$gpu = 'No graphics card'; $vendor = ''; $nvidia = $false; $vram = 0; $vramFree = 0; $users = @()
if (Get-Command nvidia-smi -ErrorAction SilentlyContinue) {
    # Read all output first: cutting the pipeline short can make a good run report failure
    $lines = @(nvidia-smi --query-gpu=name,memory.total,memory.used --format=csv,noheader,nounits)
    if ($LASTEXITCODE -eq 0 -and $lines) {
        $p = $lines[0] -split ',\s*'
        $gpu = $p[0] -replace '^NVIDIA (GeForce )?', ''
        $vram = [double]$p[1] / 1024
        $vramFree = ([double]$p[1] - [double]$p[2]) / 1024
        $nvidia = $true; $vendor = 'NVIDIA'
    }
}
if (-not $nvidia) {
    # Cards of other makers with memory of their own. Integrated graphics are left out: Ollama does not use most of them by default, and the processor does the work.
    # The registry has the real memory size; Win32_VideoController stops at 4 GB.
    $class = 'HKLM:\SYSTEM\CurrentControlSet'
    $card = Get-CimInstance Win32_VideoController | ForEach-Object {
        $maker = switch -Regex ($_.PNPDeviceID) { 'VEN_1002' { 'AMD' } 'VEN_8086' { 'Intel' } }
        $own = @{ AMD = '\bRX (\d{3,4}|Vega (56|64))\b|Radeon (AI )?PRO [WR]\d|Radeon VII'; Intel = '\bArc\b.*\b[AB]\d{2,3}M?\b' }
        $name = $_.Name -replace '\((R|TM)\)', ''
        if ($maker -and $name -match $own[$maker]) {
            $driver = (Get-ItemProperty "$class\Enum\$($_.PNPDeviceID)" -ErrorAction SilentlyContinue).Driver
            $size = (Get-ItemProperty "$class\Control\Class\$driver" -ErrorAction SilentlyContinue).'HardwareInformation.qwMemorySize'
            if ($size -is [byte[]]) { $size = [BitConverter]::ToInt64($size, 0) }
            if ($size -ge 3.5GB) { [pscustomobject]@{ name = $name -replace '^(AMD|Intel) | Graphics$', ''; maker = $maker; gb = $size / 1GB } }
        }
    } | Sort-Object gb -Descending | Select-Object -First 1
    if ($card) {
        $gpu = $card.name; $vendor = $card.maker; $vram = $card.gb; $vramFree = $null
        # Windows counts per adapter without naming it. The busiest one is taken for this card.
        try { $vramFree = [Math]::Max(0, $vram - ((Get-Counter '\GPU Adapter Memory(*)\Dedicated Usage').CounterSamples | Measure-Object CookedValue -Maximum).Maximum / 1GB) } catch { }
    }
}
if ($vendor) {
    try {
        $names = @{}
        Get-Process | ForEach-Object { $names[$_.Id] = $_.ProcessName }
        $labels = @{ vmwp = 'Docker and WSL'; dwm = 'Windows desktop'; Code = 'VS Code'; msedgewebview2 = 'Edge WebView' }
        $users = @((Get-Counter '\GPU Process Memory(*)\Dedicated Usage').CounterSamples | ForEach-Object {
            $name = $names[[int]([regex]::Match($_.InstanceName, 'pid_(\d+)').Groups[1].Value)]
            if ($name) {
                if ($labels[$name]) { $name = $labels[$name] }
                [pscustomobject]@{ name = $name; gb = $_.CookedValue / 1GB }
            }
        } | Group-Object name | ForEach-Object {
            @{ name = $_.Name; gb = ($_.Group | Measure-Object gb -Sum).Sum }
        } | Where-Object { $_.gb -ge 0.1 } | Sort-Object { $_.gb } -Descending | Select-Object -First 4)
    } catch { }
}

$disks = @{}
try { Get-PhysicalDisk | ForEach-Object { $disks[[string]$_.DeviceId] = [string]$_.MediaType } } catch { }
$os = Get-CimInstance Win32_OperatingSystem
$drives = @(Get-CimInstance Win32_LogicalDisk -Filter 'DriveType=3' | ForEach-Object {
    $type = 'Unknown'
    try { $type = $disks[[string](Get-Partition -DriveLetter $_.DeviceID[0] -ErrorAction Stop).DiskNumber] } catch { }
    @{ id = $_.DeviceID; free = $_.FreeSpace / 1GB; type = $type }
})

@{
    gpu = $gpu; vendor = $vendor; nvidia = $nvidia; vram = $vram; vramFree = $vramFree; users = $users
    ram = $os.TotalVisibleMemorySize / 1MB; ramFree = $os.FreePhysicalMemory / 1MB; drives = $drives
} | ConvertTo-Json -Depth 4 -Compress
