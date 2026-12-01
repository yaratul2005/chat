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

Stop the existing backend process, pull the reviewed `main` branch, build the SPA, then build and run the Rust server:

```powershell
cd C:\website
git pull --ff-only origin main
cd .\frontend
npm ci
npm run build
cd ..\backend
New-Item -ItemType Directory -Force C:\website\data | Out-Null
$env:PORT = "8080"
$env:BIND_ADDR = "127.0.0.1"
$env:STATIC_DIR = "C:\website\frontend\dist"
$env:PUBLIC_ORIGIN = "https://strangerchat.help"
$env:TRUST_CLOUDFLARE_HEADERS = "true"
$env:REPORTS_PATH = "C:\website\data\moderation-reports.jsonl"
cargo build --locked --release
.\target\release\strangerchat-backend.exe
```

For boot startup, schedule `C:\website\deploy\start-strangerchat.ps1` in Task Scheduler (At startup; run whether the user is logged on or not; restart the task after failure). The script binds only to loopback and writes reports under `C:\website\data`.

Only set `TRUST_CLOUDFLARE_HEADERS=true` after direct origin access is blocked as described above. The included startup script sets it for the Cloudflare-fronted deployment. The backend uses `CF-Connecting-IP` for per-IP limits and temporary under-18 restrictions, and `CF-IPCountry` for the country display. Keep the report file on access-controlled storage and include it in encrypted backups with a documented retention period.

Run the executable under a Windows service manager for automatic restart and boot startup; do not rely on an interactive PowerShell window for public service. Configure that service with the same environment variables and working directory `C:\website\backend`.

## Smoke checks

```powershell
curl.exe -i http://127.0.0.1:8080/api/v1/me
curl.exe -i https://strangerchat.help/api/v1/me
```

Both should return JSON `401` when no session cookie is supplied. Then test session creation and a two-browser chat through the public HTTPS hostname. Check `/healthz` for JSON health status.

This guide does not replace an age-assurance plan, a staffed moderation and escalation process, or legal review for the regions served.
