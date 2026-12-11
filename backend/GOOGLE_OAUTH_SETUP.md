# Google OAuth setup

StrangerChat uses Google OAuth only to verify a Google identity and its email address for the existing anonymous profile. It does not request Gmail or Drive access, and Google OAuth does not restore a chat session after its 29-day inactivity expiry.

## Google Cloud setup

1. In Google Cloud Console, create/select a project and configure the OAuth consent screen for external users.
2. Create an OAuth Client ID with application type **Web application**.
3. Add `https://strangerchat.help` as an authorized JavaScript origin.
4. Add this exact authorized redirect URI:

   `https://strangerchat.help/api/v1/auth/google/callback`

5. Copy the client ID and client secret into the Windows machine environment as described below. Never commit or share the secret.

The app requests only OpenID Connect identity and email (`openid email`). The backend checks OAuth state and nonce, validates the ID token signature against Google's published keys, and verifies the issuer, audience, expiry, and `email_verified` claim. The Google subject ID and verified email are stored with the current session. Google access and refresh tokens are not retained.

## Windows Server configuration (PowerShell as Administrator)

```powershell
[Environment]::SetEnvironmentVariable('GOOGLE_CLIENT_ID', 'YOUR_WEB_CLIENT_ID.apps.googleusercontent.com', 'Machine')
[Environment]::SetEnvironmentVariable('GOOGLE_CLIENT_SECRET', 'YOUR_WEB_CLIENT_SECRET', 'Machine')
```

Restart the backend process/service so it reads the new settings. To confirm the non-secret client ID is present in a fresh PowerShell window:

```powershell
[Environment]::GetEnvironmentVariable('GOOGLE_CLIENT_ID', 'Machine')
```

Do not print or share `GOOGLE_CLIENT_SECRET`. If it has been exposed, rotate it in Google Cloud Console and update the machine setting.

## OAuth consent screen status

Google may require verification before external users can use the app broadly, depending on the configured audience, requested scopes, and publishing state. Keep the requested scope limited to `openid email`; review Google's current OAuth verification requirements before production launch.
