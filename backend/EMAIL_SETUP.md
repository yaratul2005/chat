# Cloudflare Email Sending setup

The backend sends one-time profile verification codes through Cloudflare Email Service SMTP. Cloudflare DNS alone does not provide SMTP credentials; enable Email Sending for `strangerchat.help` and create an API token with **Email Sending: Edit** permission. The SMTP password is the API token. Cloudflare requires implicit TLS on port 465.

Configure `noreply@strangerchat.help` as an allowed sender for the onboarded domain. Use these backend settings:

- SMTP host: `smtp.mx.cloudflare.net`
- SMTP port: `465` (implicit TLS)
- SMTP username: `api_token`
- SMTP password: your Cloudflare Email Sending API token
- From address: `noreply@strangerchat.help`

The sender and endpoint are fixed in the backend; store only the API token in the Windows machine environment as `SMTP_PASSWORD`. Do not commit the token or paste it into source code. Restart the backend after changing the machine environment variable.

Email verification is optional for basic chat. Until an email is verified, profile display name, photo, bio, and relationship edits are locked. Email is private and is not included in public user profiles.
