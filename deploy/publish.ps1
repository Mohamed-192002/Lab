# Builds one folder (and a zip) that runs the whole site: the .NET API + the Angular pages in its wwwroot.
# Upload the CONTENTS of publish\ChemLab to the website root (\wwwroot) on MonsterASP (FTP, File manager or Web Deploy).
#
#   powershell -ExecutionPolicy Bypass -File deploy\publish.ps1

$ErrorActionPreference = 'Stop'
$root   = Split-Path $PSScriptRoot -Parent
$client = Join-Path $root 'chem-lab-client'
$api    = Join-Path $root 'ChemLab.Api\ChemLab.Api.csproj'
$out    = Join-Path $root 'publish\ChemLab'
$zip    = Join-Path $root 'publish\ChemLab.zip'

Write-Host '1/3  Building the Angular app (production)...' -ForegroundColor Cyan
Push-Location $client
try {
    if (-not (Test-Path 'node_modules')) { npm ci; if ($LASTEXITCODE) { throw 'npm ci failed' } }
    npx ng build --configuration production
    if ($LASTEXITCODE) { throw 'Angular build failed' }
} finally { Pop-Location }

Write-Host '2/3  Publishing the .NET API (Release)...' -ForegroundColor Cyan
if (Test-Path $out) { Remove-Item $out -Recurse -Force }
dotnet publish $api -c Release -o $out --nologo
if ($LASTEXITCODE) { throw 'dotnet publish failed' }

# the Angular output goes into the API's wwwroot
$browser = Join-Path $client 'dist\chem-lab-client\browser'
if (-not (Test-Path $browser)) { $browser = Join-Path $client 'dist\chem-lab-client' }
$wwwroot = Join-Path $out 'wwwroot'
New-Item -ItemType Directory -Force $wwwroot | Out-Null
Copy-Item (Join-Path $browser '*') $wwwroot -Recurse -Force

# never ship a local database: the server creates its own in App_Data on first start
Remove-Item (Join-Path $out 'App_Data') -Recurse -Force -ErrorAction SilentlyContinue
Get-ChildItem $out -Filter 'chemlab.db*' | Remove-Item -Force

Write-Host '3/3  Zipping...' -ForegroundColor Cyan
if (Test-Path $zip) { Remove-Item $zip -Force }
Compress-Archive -Path (Join-Path $out '*') -DestinationPath $zip

$size = [math]::Round((Get-Item $zip).Length / 1MB, 1)
Write-Host "Done: $out" -ForegroundColor Green
Write-Host "      $zip ($size MB)" -ForegroundColor Green
