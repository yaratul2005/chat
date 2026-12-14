# Meta Pixel and Conversions API setup

The code now gates Google Tag Manager behind the optional measurement choice. On public pages, a visitor can allow or reject measurement. A stored acceptance also lets GTM receive the guest-session conversion in `/chat`; the app route itself does not emit a page-view event. If there is no acceptance, neither Pixel nor CAPI events are sent. Cookie preferences can be changed from the footer of public pages.

## Configure the GTM container

Use the container `GTM-5N5M39JN`. The site loads it only after a visitor allows optional measurement. Add the Meta Pixel using a reviewed Meta Pixel tag template from GTM's template gallery; do not add a Custom HTML tag that requires relaxing the site's Content Security Policy.

1. Create a Data Layer Variable named `event_id`, with Data Layer Variable Name `event_id`.
2. Create a Custom Event trigger named `SC Meta Ready` for `sc_meta_pixel_ready`. Use it only for the Pixel initialization/base tag. Do not send a PageView from this trigger.
3. Create a Custom Event trigger named `SC Public Page View` for `sc_public_page_view`. Send Meta's standard `PageView` event from this trigger. It fires only on public pages, after consent.
4. Create a Custom Event trigger named `SC Guest Session Created` for `sc_guest_session_created`. Send a custom Meta event named `GuestSessionCreated`; set the event ID/deduplication field to `{{event_id}}`. This event is pushed only after a new guest session was successfully created and optional measurement was accepted.
5. Ensure Meta Pixel tags use those triggers rather than `All Pages`, then publish the container. Existing Google tags also load only after the visitor allows optional measurement.
6. Disable automatic advanced matching and automatic event detection for this Pixel. Do not add profile values, form contents, chat interactions, or email fields to Meta tags.

Meta Pixel events sent from the browser and CAPI use the same `GuestSessionCreated` name and random event ID. Meta can therefore deduplicate the pair. PageView is browser-only.

## Configure the Rust service on Windows/IIS

Create a Meta dataset/Pixel and a Conversions API access token in Meta Events Manager. Pixel ID is public configuration; the access token is secret. In an elevated PowerShell window, set these machine variables (replace the placeholders locally; do not paste the token into chat or source control):

```powershell
[Environment]::SetEnvironmentVariable('META_PIXEL_ID', '<your numeric dataset or pixel ID>', 'Machine')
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

The backend sends only `GuestSessionCreated`, its timestamp, the random deduplication ID, the fixed `/chat` source URL, and the browser user-agent required for website events. It deliberately does not send an IP address, email, profile data, or chat data. CAPI failure is logged without blocking guest session creation.

## Deployment checklist

- Verify the domain in Meta Business settings and check the destination and ad category are eligible before launching ads.
- In Meta Events Manager, confirm the Pixel ID in GTM is identical to `META_PIXEL_ID` on the backend.
- Check the browser Pixel request and CAPI event in Test Events, then confirm deduplication and remove the test code.
- Confirm the live IIS CSP includes `connect.facebook.net` and `www.facebook.com`, as in `frontend/public/web.config`.
- Rebuild the frontend and backend, publish `frontend/dist`, and restart the backend after setting machine variables.
