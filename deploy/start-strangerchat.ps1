$ErrorActionPreference = 'Stop'

$projectRoot = Split-Path -Parent $PSScriptRoot
$backendPath = Join-Path $projectRoot 'backend'
$staticPath = Join-Path $projectRoot 'frontend\dist'
$dataPath = Join-Path $projectRoot 'data'

New-Item -ItemType Directory -Force -Path $dataPath | Out-Null
New-Item -ItemType Directory -Force -Path (Join-Path $dataPath 'chat-history') | Out-Null

$env:PORT = '8080'
$env:BIND_ADDR = '127.0.0.1'
$env:STATIC_DIR = $staticPath
$env:PUBLIC_ORIGIN = 'https://strangerchat.help'
$env:TRUST_CLOUDFLARE_HEADERS = 'true'
$env:REPORTS_PATH = Join-Path $dataPath 'moderation-reports.jsonl'
$env:CHAT_HISTORY_DIR = Join-Path $dataPath 'chat-history'
$env:ADMIN_IP_ENCRYPTION_KEY = [Environment]::GetEnvironmentVariable('ADMIN_IP_ENCRYPTION_KEY', 'Machine')
$env:ADMIN_USERNAME = [Environment]::GetEnvironmentVariable('ADMIN_USERNAME', 'Machine')
$env:ADMIN_PASSWORD_HASH = [Environment]::GetEnvironmentVariable('ADMIN_PASSWORD_HASH', 'Machine')
$env:TURNSTILE_SITE_KEY = [Environment]::GetEnvironmentVariable('TURNSTILE_SITE_KEY', 'Machine')
$env:TURNSTILE_SECRET_KEY = [Environment]::GetEnvironmentVariable('TURNSTILE_SECRET_KEY', 'Machine')
if (-not $env:MONGODB_URI) { $env:MONGODB_URI = 'mongodb://127.0.0.1:27017' }
if (-not $env:MONGODB_DATABASE) { $env:MONGODB_DATABASE = 'strangerchat' }

Set-Location $backendPath
& (Join-Path $backendPath 'target\release\strangerchat-backend.exe')
exit $LASTEXITCODE
