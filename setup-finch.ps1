# Run from a normal Windows x64 PowerShell session.
param(
    [ValidateSet('setup','start','stop','check','logs')]
    [string]$Action = 'setup',
    [switch]$Rebuild,
    [string]$Tools = 'E:\DevTools'
)
$ErrorActionPreference = 'Stop'
$finch = Join-Path $Tools 'Finch\bin\finch.exe'
$image = 'sing-english:finch-local'
$compose = @('compose','-f','finch-compose.yaml','-p','sing-english')
function Invoke-FinchCommand {
    & $finch @args
    if ($LASTEXITCODE) { throw "Finch failed ($LASTEXITCODE): $args" }
}
function Install-FinchWindows {
    if ($env:PROCESSOR_ARCHITECTURE -ne 'AMD64') { throw 'Windows x64 required.' }
    $dir = Join-Path $Tools 'Installers'
    New-Item -ItemType Directory -Force $dir | Out-Null
    $msi = Join-Path $dir 'Finch-v1.19.0.msi'
    if (!(Test-Path $msi)) {
        curl.exe -fsSL --retry 2 https://github.com/runfinch/finch/releases/download/v1.19.0/Finch-v1.19.0.msi -o $msi
        if ($LASTEXITCODE) { throw 'Finch download failed.' }
    }
    if ((Get-FileHash $msi).Hash -ne '8a7987fbad5015a56c7d20a837af869f76bc2aa2f57d7f6fc621a043948b473e' -or
        (Get-AuthenticodeSignature $msi).Status -ne 'Valid') { throw 'Invalid Finch installer.' }
    $options = '/i "{0}" INSTALLFOLDER="{1}\Finch" /passive /norestart' -f $msi,$Tools
    $p = Start-Process msiexec.exe -Verb RunAs -ArgumentList $options -Wait -PassThru
    if ($p.ExitCode -or !(Test-Path $finch)) { throw "Check installer or restart Windows ($($p.ExitCode))." }
}
function Set-NewStorageLink($Path,$Target) {
    if (!(Test-Path -LiteralPath $Path)) {
        New-Item -ItemType Directory -Force (Split-Path $Path) | Out-Null
        New-Item -ItemType Directory -Force $Target | Out-Null
        New-Item -ItemType Junction -Path $Path -Target $Target | Out-Null
    }
}
Push-Location -LiteralPath $PSScriptRoot
try {
    if ($Action -eq 'setup') {
        wsl.exe --version | Out-Null
        if ($LASTEXITCODE) {
            $p = Start-Process wsl.exe -ArgumentList '--install --no-distribution --web-download' -Verb RunAs -Wait -PassThru
            if ($p.ExitCode) { throw 'Finish WSL installation, restart if required, then rerun setup.' }
        }
    }
    if (!(Test-Path $finch)) {
        $existing = Get-Command finch.exe -ErrorAction SilentlyContinue
        if ($existing) { $finch = $existing.Source }
        elseif ($Action -eq 'setup') { Install-FinchWindows }
        else { throw 'Run setup first. See docs/WINDOWS.md.' }
    }
    $state = Invoke-FinchCommand vm status
    if ($Action -eq 'check') {
        if ($state -ne 'Running') { throw "Finch VM: $state" }
        Invoke-FinchCommand info | Out-Null
        Invoke-FinchCommand compose version
        return
    }
    if ($Action -in 'stop','logs') {
        if ($state -ne 'Running') { Write-Host "VM: $state"; return }
        if ($Action -eq 'stop') { Invoke-FinchCommand @compose down }
        else { Invoke-FinchCommand @compose logs }
        return
    }
    if ($state -eq 'Nonexistent') {
        Set-NewStorageLink "$env:LOCALAPPDATA\.finch\.disks" "$Tools\FinchDisks"
        Set-NewStorageLink "$env:LOCALAPPDATA\lima\download" "$Tools\LimaCache"
        # WSL cannot attach the first persistent disk without a WSL 2 distribution.
        $distros = Get-ChildItem 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Lxss' -ErrorAction SilentlyContinue |
            Get-ItemProperty | Where-Object { $_.Version -eq 2 -and $_.DistributionName }
        $imported = $false
        try {
            if (!$distros) {
                $root = Split-Path (Split-Path $finch)
                $tar = Get-ChildItem "$root\os\finch-*.tar.gz" | Select-Object -First 1
                if (!$tar) { throw 'Install a WSL 2 distribution first.' }
                $tempName = 'SingEnglish-' + [guid]::NewGuid().ToString('N')
                wsl.exe --import $tempName "$Tools\$tempName" $tar.FullName --version 2
                if ($LASTEXITCODE) { throw 'WSL 2 import failed. Check virtualization and restart Windows.' }
                $imported = $true
                wsl.exe -d $tempName -- uname -r
                if ($LASTEXITCODE) { throw 'WSL 2 did not start.' }
            }
            & $finch vm init
            if ($LASTEXITCODE) {
                if ((Invoke-FinchCommand vm status) -ne 'Stopped') { throw 'Check WSL 2 and retry setup.' }
                Invoke-FinchCommand vm start
            }
        } finally {
            if ($imported) { wsl.exe --unregister $tempName }
        }
    } elseif ($state -eq 'Stopped') { Invoke-FinchCommand vm start }
    elseif ($state -ne 'Running') { throw "Unexpected VM state: $state" }
    Invoke-FinchCommand info | Out-Null
    if (!(Test-Path .env)) { Copy-Item .env.example .env }
    New-Item -ItemType Directory -Force data | Out-Null
    if ($Action -eq 'setup' -or $Rebuild) { Invoke-FinchCommand build -t $image . }
    Invoke-FinchCommand @compose up -d
    for ($i=0; $i -lt 45; $i++) {
        try {
            $health = Invoke-RestMethod http://127.0.0.1:3000/api/health -TimeoutSec 2
            if ($health.ok) { Write-Host 'Ready at http://127.0.0.1:3000'; return }
        } catch { }
        Start-Sleep 2
    }
    throw 'Health check timed out. Run setup-finch.ps1 logs.'
} finally { Pop-Location }
