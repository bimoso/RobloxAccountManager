# Run after the frontend and x64 custom-protocol release builds. Chrome is
# installed by Windows users independently, and no profiles belong in this ZIP.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$dist = Join-Path $root 'dist'
$binary = Join-Path $root 'src-tauri/target/x86_64-pc-windows-msvc/release/robloxaccountmanager.exe'
$index = [IO.File]::ReadAllText((Join-Path $root 'frontend/dist/index.html'))
$chunk = [regex]::Match($index, 'index-[a-zA-Z0-9_-]+\.js').Value
$bytes = [Text.Encoding]::UTF8.GetString([IO.File]::ReadAllBytes($binary))
if (!$chunk -or !$bytes.Contains($chunk) -or !$bytes.Contains('chrome_open_account') -or
    $bytes.Contains('apostate_open') -or $bytes.Contains('wayfern_login')) {
    throw 'Rebuild the release executable with the current Chrome frontend.'
}
foreach ($name in 'manifest.json', 'login.js', 'worker.js') {
    $source = [IO.File]::ReadAllText((Join-Path $root "chrome-login/$name"))
    if (!$bytes.Contains($source)) { throw "Rebuild RAM with the current login assistant ($name)." }
}

$members = [ordered]@{
    'RAM.exe' = $binary
    'RobloxNative.exe' = Join-Path $root 'native-helper/RobloxNative.exe'
    'RobloxNative.cs' = Join-Path $root 'native-helper/RobloxNative.cs'
}
[void][IO.Directory]::CreateDirectory($dist)
$output = Join-Path $dist 'RAM-Chrome-win-x64.zip'
$staging = "$output.$([guid]::NewGuid().ToString('N')).tmp"
Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip = [IO.Compression.ZipFile]::Open($staging, [IO.Compression.ZipArchiveMode]::Create)
try {
    foreach ($name in $members.Keys) {
        [void][IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $members[$name], $name)
    }
} finally { $zip.Dispose() }

$zip = [IO.Compression.ZipFile]::OpenRead($staging)
try {
    foreach ($name in $members.Keys) {
        $stream = $zip.GetEntry($name).Open()
        try {
            if ((Get-FileHash -InputStream $stream).Hash -ne (Get-FileHash -LiteralPath $members[$name]).Hash) {
                throw "Archive mismatch for $name"
            }
        } finally { $stream.Dispose() }
    }
} finally { $zip.Dispose() }
[IO.File]::Move($staging, $output, $true)
Get-Item -LiteralPath $output | Select-Object FullName, Length
