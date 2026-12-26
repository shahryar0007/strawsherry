# Builds sherry.exe for others: the same program, without this PC's user name and folders in its error texts.
$ErrorActionPreference = 'Stop'
$cargo = if ($env:CARGO_HOME) { $env:CARGO_HOME } else { "$env:USERPROFILE\.cargo" }
# Separated by 0x1f, so folders with spaces work
$env:CARGO_ENCODED_RUSTFLAGS = "--remap-path-prefix=$cargo=cargo", "--remap-path-prefix=$env:USERPROFILE=home" -join [char]0x1f
$root = Split-Path $PSScriptRoot
cargo build --release --locked --manifest-path "$root\Cargo.toml" --target-dir "$root\target\public"
if ($LASTEXITCODE) { throw 'The build failed.' }
$exe = "$root\target\public\release\sherry.exe"
$text = [Text.Encoding]::GetEncoding(28591).GetString([IO.File]::ReadAllBytes($exe))
if ($text.Contains($env:USERPROFILE)) { throw 'The program still contains your user folder.' }
"$exe`nSHA-256 $((Get-FileHash $exe).Hash.ToLower())"
