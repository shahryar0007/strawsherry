# Reports which programs Strawsherry relies on are installed. Installs and changes nothing.
[Console]::OutputEncoding = New-Object Text.UTF8Encoding $false
# A program installed a moment ago is on the saved PATH, but not yet on the one Strawsherry started with
$env:Path = (@($env:Path) + [Environment]::GetEnvironmentVariable('Path', 'Machine') + [Environment]::GetEnvironmentVariable('Path', 'User')) -join ';'
function Find-Version($command) {
    if (-not (Get-Command $command -ErrorAction SilentlyContinue)) { return $null }
    $m = [regex]::Match((& $command --version | Out-String), '\d+(\.\d+)+')
    if ($m.Success) { $m.Value } else { 'installed' }
}
$comfy = Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*', 'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*' -ErrorAction SilentlyContinue |
    Where-Object { $_.DisplayName -match '^Comfy(UI)?( Desktop)?( \d|$)' } | Select-Object -First 1
@{
    opencode = Find-Version 'opencode'; ollama = Find-Version 'ollama'; basalt = Find-Version 'basalt'
    comfy = $(if ($comfy) { if ($comfy.DisplayVersion) { [string]$comfy.DisplayVersion } else { 'installed' } } else { $null })
} | ConvertTo-Json -Compress
exit 0
