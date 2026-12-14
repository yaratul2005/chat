# Meta Pixel and Conversions API setup

The code gates both Google Tag Manager and the Meta Pixel behind the optional measurement choice. On public pages, a visitor can allow or reject measurement. The Pixel tracks `PageView` on public pages and `GuestSessionCreated` after a new guest session succeeds. A stored acceptance also allows the matching guest-session event from `/chat`; the app route does not emit a Pixel PageView. If there is no acceptance, neither Pixel nor CAPI events are sent. Cookie preferences can be changed from the footer of public pages.

## Configure the GTM container

Use the container `GTM-5N5M39JN`. The site loads it only after a visitor allows optional measurement. The Meta Pixel is installed by the site's consent-gated loader, not by GTM. Remove any Meta Pixel tags from the GTM container to prevent duplicate events. Do not add the Pixel snippet as Custom HTML; that would bypass the site's intended consent flow and may be blocked by CSP.

1. Keep Google measurement tags scoped to the `sc_public_page_view` and `sc_guest_session_created` custom events where practical. The guest-session event contains no session identifier or profile fields.
2. Do not configure Meta Pixel tags in GTM; the site loader already sends the Pixel events after consent.
3. Publish the container. Existing Google tags also load only after the visitor allows optional measurement.

The browser Pixel and server CAPI send `GuestSessionCreated` with the same random event ID. Meta can therefore deduplicate the pair. `PageView` is browser-only.

## Configure the Rust service on Windows/IIS

Create a Meta dataset/Pixel and a Conversions API access token in Meta Events Manager. Pixel ID is public configuration; the access token is secret. In an elevated PowerShell window, set these machine variables (replace the placeholders locally; do not paste the token into chat or source control):

```powershell
[Environment]::SetEnvironmentVariable('META_PIXEL_ID', '29571426189184251', 'Machine')
[Environment]::SetEnvironmentVariable('META_CAPI_ACCESS_TOKEN', '<your Conversions API access token>', 'Machine')
[Environment]::SetEnvironmentVariable('META_GRAPH_API_VERSION', 'v25.0', 'Machine')
```

Restart the backend process/service so it reads the new variables. For Events Manager testing, temporarily set the optional test code and restart the backend:

```powershell
[Environment]::SetEnvironmentVariable('META_CAPI_TEST_EVENT_CODE', '<test event code>', 'Machine')
```

Create one consented guest session, verify both browser and server copies appear with the same event ID, then remove the test code and restart:

```powershell
[Environment]::SetEnvironmentVariable('META_CAPI_TEST_EVENT_CODE', $null, 'Machine')
```

The backend sends `GuestSessionCreated`, its timestamp, the random deduplication ID, the fixed `/chat` source URL, browser user-agent, and the consented `_fbp`/`_fbc` browser identifiers when present. Meta rejects server events with only a user-agent, so the backend skips sending if neither browser identifier cookie is available. It deliberately does not send an IP address, email, profile data, or chat data. CAPI failure is logged without blocking guest session creation.

## Deployment checklist

- Verify the domain in Meta Business settings and check the destination and ad category are eligible before launching ads.
- In Meta Events Manager, confirm the Pixel ID `29571426189184251` in the site loader is identical to `META_PIXEL_ID` on the backend.
- Check the browser Pixel request and CAPI event in Test Events, then confirm deduplication and remove the test code.
- Confirm the live IIS CSP includes `connect.facebook.net` and `www.facebook.com`, as in `frontend/public/web.config`.
- Rebuild the frontend and backend, publish `frontend/dist`, and restart the backend after setting machine variables.
