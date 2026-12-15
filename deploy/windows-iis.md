# Windows Server and IIS

This is the supported deployment path for a Windows VM. IIS terminates HTTPS and proxies `/api/*`, `/ws`, and health checks to the Rust process on loopback. IIS serves the Vite `dist` folder.

## IIS requirements

- Install IIS URL Rewrite and Application Request Routing (ARR), enable ARR proxying, and install the IIS WebSocket Protocol feature.
- Set the `strangerchat.help` site physical path to `C:\website\frontend\dist` (or the deployed `dist` directory).
- Keep the Rust listener bound to `127.0.0.1:8080`. Do not expose port 8080 publicly.
- Keep the VM origin behind Cloudflare. Restrict inbound 80/443 at the Azure NSG and Windows Firewall to Cloudflare's published IP ranges before trusting Cloudflare request headers.
- Deploy the `web.config` generated into `dist`; it contains API/WebSocket proxying and response security headers.

Enable ARR proxying from an Administrator PowerShell:

```powershell
Install-WindowsFeature Web-WebSockets
& "$env:windir\System32\inetsrv\appcmd.exe" set config -section:system.webServer/proxy /enabled:true /commit:apphost
& "$env:windir\System32\inetsrv\appcmd.exe" set config "strangerchat.help" -section:system.webServer/webSocket /enabled:true /commit:apphost
```

The WebSocket Protocol role service must be installed and enabled for IIS to forward the `/ws` upgrade. Microsoft documents the role service and `system.webServer/webSocket` setting in its [IIS WebSocket configuration guide](https://learn.microsoft.com/iis/configuration/system.webserver/websocket).

## Build and run

For local storage, install MongoDB Community Server on the same VM as a Windows service. Keep it bound to loopback and do not open port `27017` in the Azure NSG or Windows Firewall. The backend defaults to `mongodb://127.0.0.1:27017`, database `strangerchat`. For Azure DocumentDB, set `MONGODB_URI` to the cluster URI and `MONGODB_DATABASE` to `strangerchat` before starting the backend; keep the URI and password out of Git and allow the VM's outbound address in the cluster firewall.

Start MongoDB before the Rust backend. Stop the existing backend process, pull the reviewed `main` branch, build the SPA, then build and run the Rust server:

The licensed avatar artwork is intentionally excluded from Git. Before building, privately copy all 95 SVGs from the supplied `Userpics\SVG\Circle` folder into `frontend\public\profile\Userpics\SVG\Circle`; Vite copies them into `dist` for IIS to serve. The build checks that every cataloged avatar exists and stops with an explicit error if any are missing. Do not copy the package or its design files into the repository.

```powershell
cd C:\website
if (Test-Path .\backend\Cargo.lock) {
    $lockTracked = git ls-files --error-unmatch backend/Cargo.lock 2>$null
    $lockBackup = ".\backend\Cargo.lock.local-$(Get-Date -Format 'yyyyMMdd-HHmmss')"
    if ($lockTracked -and (git status --porcelain -- backend/Cargo.lock)) {
        Copy-Item .\backend\Cargo.lock $lockBackup
        git restore --source=HEAD --staged --worktree -- .\backend\Cargo.lock
    } elseif (-not $lockTracked) {
        Move-Item .\backend\Cargo.lock $lockBackup
    }
}
git pull --ff-only origin main
cd .\frontend
npm ci
npm run build
cd ..\backend
New-Item -ItemType Directory -Force C:\website\data | Out-Null
New-Item -ItemType Directory -Force C:\website\data\chat-history | Out-Null
$env:PORT = "8080"
$env:BIND_ADDR = "127.0.0.1"
$env:STATIC_DIR = "C:\website\frontend\dist"
$env:PUBLIC_ORIGIN = "https://strangerchat.help"
$env:TRUST_CLOUDFLARE_HEADERS = "true"
$env:REPORTS_PATH = "C:\website\data\moderation-reports.jsonl"
$env:CHAT_HISTORY_DIR = "C:\website\data\chat-history"
$env:ADMIN_IP_ENCRYPTION_KEY = [Environment]::GetEnvironmentVariable('ADMIN_IP_ENCRYPTION_KEY', 'Machine')
if (-not $env:MONGODB_URI) { $env:MONGODB_URI = "mongodb://127.0.0.1:27017" }
if (-not $env:MONGODB_DATABASE) { $env:MONGODB_DATABASE = "strangerchat" }
cargo build --locked --release
.\target\release\strangerchat-backend.exe
```

Sessions are stored with only the SHA-256 hash of the `sc_session` cookie and expire after 29 days without activity. A separate HttpOnly `sc_browser` cookie is hashed for browser-level signup limits. Each username is unique to one session; expired or ended sessions release their username. Authenticated directory requests include offline profiles until their session expires. MongoDB stores hashed IP identifiers for network-level limits; raw IP addresses and browser fingerprints are not stored. The app allows up to 3 new sessions per browser cookie and 5 per IP per UTC day. Chat messages are stored in `C:\website\data\chat-history` as one JSONL file per conversation, not in MongoDB. Message history is kept in per-conversation JSONL files without automatic age- or count-based deletion. MongoDB keeps participant/profile metadata and current inbox state; messages older than one hour remain file-backed historical records while recent conversation metadata stays active. The history directory is primary storage, not a backup: maintain encrypted off-VM backups and test restores. On startup, the backend removes the old chat-history TTL index and expiry fields, then migrates any existing MongoDB message arrays to files and unsets them from their documents. Keep this directory persistent, restrict NTFS access to the backend service identity and administrators, and include it in encrypted backups. The current in-process locking assumes one backend instance using this directory.

For boot startup, schedule `C:\website\deploy\start-strangerchat.ps1` in Task Scheduler (At startup; run whether the user is logged on or not; restart the task after failure). The script binds only to loopback and writes reports under `C:\website\data`.

## Owner admin portal

The private moderation and operations console is served at `https://strangerchat.help/admin`. It has no default credentials and remains locked until both `ADMIN_USERNAME` and `ADMIN_PASSWORD_HASH` are configured for the backend process. The password hash uses Argon2; the raw password is never saved by the application. Admin sessions are separate from guest sessions, stored as token hashes in MongoDB, expire after 12 hours, and use an HttpOnly, SameSite=Strict cookie. Reports and administrative decisions are stored in MongoDB; the existing JSONL report file is retained as a migration/backup mirror.

Guest session creation and admin sign-in require Cloudflare Turnstile. In the Cloudflare dashboard, create a Managed Turnstile widget and allow the `strangerchat.help` hostname. Add its site key and secret key to machine environment variables in an elevated PowerShell. Prompt for the secret so it is not included in command history:

```powershell
$turnstileSiteKey = Read-Host 'Turnstile site key'
$turnstileSecretSecure = Read-Host 'Turnstile secret key' -AsSecureString
$turnstileSecret = [System.Net.NetworkCredential]::new('', $turnstileSecretSecure).Password
[Environment]::SetEnvironmentVariable('TURNSTILE_SITE_KEY', $turnstileSiteKey, 'Machine')
[Environment]::SetEnvironmentVariable('TURNSTILE_SECRET_KEY', $turnstileSecret, 'Machine')
Remove-Variable turnstileSiteKey, turnstileSecretSecure, turnstileSecret
```

The startup script reads those machine variables each time the backend starts. Restart the scheduled task after configuring them. The backend fails closed for account creation and admin login if the keys are missing or Siteverify is unavailable; configure the Turnstile widget before deploying this backend update. Keep the secret key out of Git and never put it in frontend code. The frontend loads the public site key from `/api/v1/security/turnstile` and sends each one-use token to the backend for Cloudflare verification, including the expected hostname and form action.

After building the release executable, run this from an elevated PowerShell. The executable prompts for the password without echoing it and prints an Argon2 hash. Store the hash and username in machine environment variables so the scheduled backend process can read them; never commit the hash or the raw password to Git.

```powershell
cd C:\website\backend
$adminHash = (& .\target\release\strangerchat-backend.exe --hash-admin-password).Trim()
if ($LASTEXITCODE -ne 0 -or -not $adminHash.StartsWith('$argon2')) { throw 'Admin password hash generation failed.' }
[Environment]::SetEnvironmentVariable('ADMIN_USERNAME', 'ratul', 'Machine')
[Environment]::SetEnvironmentVariable('ADMIN_PASSWORD_HASH', $adminHash, 'Machine')
Remove-Variable adminHash
```

Restart the scheduled task (a running process does not inherit environment changes), deploy the newly built `frontend/dist`, then open `/admin` and sign in. Change the password by generating a new hash and replacing the machine environment variable, then restart the backend. Limit Windows administrator access because machine environment variables are available to privileged local users. The portal lists guest sessions and their expiry, handles reports, applies/releases account restrictions, and records owner actions. It does not show IP hashes or raw IP addresses.

Only set `TRUST_CLOUDFLARE_HEADERS=true` after direct origin access is blocked as described above. The included startup script sets it for the Cloudflare-fronted deployment. The backend uses `CF-Connecting-IP` for per-IP limits and temporary under-18 restrictions, and `CF-IPCountry` for the country display. Keep the report file on access-controlled storage and include it in encrypted backups with a documented retention period.

Run the executable under a Windows service manager for automatic restart and boot startup; do not rely on an interactive PowerShell window for public service. Configure that service with the same environment variables and working directory `C:\website\backend`.

## Smoke checks

```powershell
curl.exe -i http://127.0.0.1:8080/api/v1/me
curl.exe -i https://strangerchat.help/api/v1/me
```

Both should return JSON `401` when no session cookie is supplied. Then test session creation and a two-browser chat through the public HTTPS hostname. Check `/healthz` for JSON health status.

This guide does not replace an age-assurance plan, a staffed moderation and escalation process, or legal review for the regions served.
