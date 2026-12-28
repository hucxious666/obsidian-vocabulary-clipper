[CmdletBinding()]
param(
    [switch]$SkipDictionary,
    [switch]$NoOpenChrome
)

$ErrorActionPreference = 'Stop'
$HOST_NAME = 'com.local.obsidian_vocabulary_clipper'
$EXTENSION_ID = 'mmjlnnjlmoladaommpnekimbpfmfdnmj'

function Write-Utf8NoBom {
    param([string]$Path, [string]$Value)
    $encoding = New-Object System.Text.UTF8Encoding($false)
    [System.IO.File]::WriteAllText($Path, $Value, $encoding)
}

function Find-Python {
    # Reuse the host runtime on upgrade, even when it is no longer on PATH.
    $candidates = @()
    $previous = Join-Path $appDirectory 'python-path.txt'
    if (Test-Path -LiteralPath $previous -PathType Leaf) {
        $candidates += ([IO.File]::ReadAllText($previous)).Trim()
    }
    $candidates += @(Get-Command python.exe -CommandType Application -All -ErrorAction SilentlyContinue |
        Where-Object { $_.Source -notlike '*\Microsoft\WindowsApps\python.exe' } |
        Select-Object -ExpandProperty Source)
    $candidates += Join-Path $env:LOCALAPPDATA 'Programs\Python\Python313\python.exe'
    foreach ($root in 'HKCU:\Software\Python\PythonCore', 'HKLM:\Software\Python\PythonCore') {
        foreach ($version in (Get-ChildItem -LiteralPath $root -ErrorAction SilentlyContinue)) {
            $install = Get-Item -LiteralPath (Join-Path $version.PSPath 'InstallPath') -ErrorAction SilentlyContinue
            if ($install) { $candidates += $install.GetValue('ExecutablePath') }
        }
    }
    foreach ($candidate in ($candidates | Select-Object -Unique)) {
        if (!$candidate -or !(Test-Path -LiteralPath $candidate -PathType Leaf)) { continue }
        try {
            $ok = & $candidate -I -B -c "import sys,sqlite3,ssl; print(int(sys.version_info >= (3, 11)))" 2>$null
            if ($LASTEXITCODE -eq 0 -and $ok -eq '1') { return $candidate }
        } catch { continue }
    }
}

function Resolve-Python {
    $runtime = Find-Python
    if ($runtime) { return $runtime }
    $winget = Get-Command winget.exe -CommandType Application -ErrorAction SilentlyContinue
    if (!$winget) {
        throw 'Install or update App Installer from Microsoft Store, then run setup again. Lite mode needs only the extension folder.'
    }
    $answer = Read-Host 'Full mode needs Python 3.11+. Install Python 3.13 for this user with WinGet now? [y/N]'
    if ($answer -notin 'y', 'yes') { return $null }
    & $winget.Source install --exact --id Python.Python.3.13 --source winget --scope user | Out-Host
    if ($LASTEXITCODE -ne 0) { throw "Python installation failed (WinGet exit $LASTEXITCODE). Please retry setup." }
    $runtime = Find-Python
    if (!$runtime) { throw 'Python was not found after installation. Reopen PowerShell and retry setup.' }
    return $runtime
}

function Copy-ApplicationFiles {
    param([string]$SourceRoot, [string]$AppDirectory, [string]$PythonPath)

    New-Item -ItemType Directory -Path $AppDirectory -Force | Out-Null
    New-Item -ItemType Directory -Path (Join-Path $AppDirectory 'data\dictionaries') -Force | Out-Null
    Remove-Item -LiteralPath (Join-Path $AppDirectory 'clipper') -Recurse -Force -ErrorAction SilentlyContinue
    Remove-Item -LiteralPath (Join-Path $AppDirectory 'extension') -Recurse -Force -ErrorAction SilentlyContinue
    foreach ($file in @(
        'native_host.py', 'host.bat', 'dictionary-manager.ps1', 'dictionary-catalog.json',
        'ECDICT-LICENSE.txt', 'THIRD_PARTY_NOTICES.md'
    )) {
        Copy-Item -LiteralPath (Join-Path $SourceRoot $file) -Destination $AppDirectory -Force
    }
    Copy-Item -LiteralPath (Join-Path $SourceRoot 'data\SOURCE.txt') -Destination (Join-Path $AppDirectory 'data') -Force
    Copy-Item -LiteralPath (Join-Path $SourceRoot 'clipper') -Destination $AppDirectory -Recurse -Force
    Copy-Item -LiteralPath (Join-Path $SourceRoot 'extension') -Destination $AppDirectory -Recurse -Force
    Write-Utf8NoBom -Path (Join-Path $AppDirectory 'python-path.txt') -Value $PythonPath
}

function Register-NativeHost {
    param([string]$AppDirectory)

    $manifestPath = Join-Path $AppDirectory "$HOST_NAME.json"
    $manifest = [ordered]@{
        name = $HOST_NAME
        description = 'Obsidian Vocabulary Clipper local host'
        path = (Join-Path $AppDirectory 'host.bat')
        type = 'stdio'
        allowed_origins = @("chrome-extension://$EXTENSION_ID/")
    }
    Write-Utf8NoBom -Path $manifestPath -Value ($manifest | ConvertTo-Json -Depth 4)

    $registryPath = "HKCU:\Software\Google\Chrome\NativeMessagingHosts\$HOST_NAME"
    New-Item -Path $registryPath -Force | Out-Null
    Set-Item -Path $registryPath -Value $manifestPath
}

function Open-DictionaryManager {
    param([string]$AppDirectory)
    $script = Join-Path $AppDirectory 'dictionary-manager.ps1'
    Start-Process -FilePath 'powershell.exe' -WindowStyle Hidden -ArgumentList @(
        '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $script
    )
}

$sourceRoot = $PSScriptRoot
$installRoot = Join-Path $env:LOCALAPPDATA 'ObsidianVocabularyClipper'
$appDirectory = Join-Path $installRoot 'app'
$pythonPath = Resolve-Python
if (!$pythonPath) {
    Write-Host 'Setup cancelled. For Lite mode, load the extension folder directly in Chrome.'
    return
}

Copy-ApplicationFiles -SourceRoot $sourceRoot -AppDirectory $appDirectory -PythonPath $pythonPath
Register-NativeHost -AppDirectory $appDirectory
if (-not $SkipDictionary) { Open-DictionaryManager -AppDirectory $appDirectory }

$extensionPath = Join-Path $appDirectory 'extension'
Write-Host ''
Write-Host 'Installation completed.' -ForegroundColor Green
Write-Host "Extension directory: $extensionPath"
Write-Host "Extension ID: $EXTENSION_ID"
Write-Host 'Dictionaries are downloaded on demand and are never copied from the Git repository.'
Write-Host 'Open chrome://extensions, enable Developer mode, click Load unpacked, and select the extension directory above.'
Write-Host 'Already using Lite mode? Keep the extension loaded and switch to Full mode in General settings.'

if (-not $NoOpenChrome) {
    $chromeCandidates = @(
        "$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
        "$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe"
    )
    $chrome = $chromeCandidates | Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1
    if ($chrome) { Start-Process -FilePath $chrome -ArgumentList 'chrome://extensions' }
}
