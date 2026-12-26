# Checks, adds or removes Strawsherry's folder in this user's PATH. SHERRY_ACTION is check, add or remove.
# SHERRY_OLD is the folder Strawsherry added earlier; it is replaced when Strawsherry has moved.
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object Text.UTF8Encoding $false
$folder = $env:SHERRY_FOLDER
function Test-Same($entry, $other) { $other -and [Environment]::ExpandEnvironmentVariables($entry).Trim().TrimEnd('\') -eq $other.TrimEnd('\') }

$key = [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey('Environment')
# Read it unexpanded, so entries such as %USERPROFILE%\bin stay as they are
$text = [string]$key.GetValue('Path', '', 'DoNotExpandEnvironmentNames')
$entries = @($text -split ';')

if ($env:SHERRY_ACTION -ne 'check') {
    if ($env:SHERRY_ACTION -eq 'add' -and $folder -match '[;%]') { [Console]::Error.Write('bad folder'); exit 1 }
    $kind = if ($key.GetValueNames() -contains 'Path') { $key.GetValueKind('Path') } else { 'ExpandString' }
    $entries = @($entries | Where-Object { -not (Test-Same $_ $folder) -and -not (Test-Same $_ $env:SHERRY_OLD) })
    if ($env:SHERRY_ACTION -eq 'add') { $entries = @($entries | Where-Object { $_ }) + $folder }
    $key.SetValue('Path', ($entries -join ';'), $kind)
    # Changing any user variable this way tells Windows to reread them; this one does not exist
    [Environment]::SetEnvironmentVariable('SherryRefresh', $null, 'User')
}
@{ on = [bool]@($entries | Where-Object { Test-Same $_ $folder }).Count } | ConvertTo-Json -Compress
