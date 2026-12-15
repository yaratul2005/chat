const MEASUREMENT_CONSENT_KEY = 'sc-marketing-consent';

declare global {
  interface Window {
    dataLayer?: Array<Record<string, unknown>>;
  }
}

export function trackGuestSessionCreated(): void {
  try {
    if (window.localStorage.getItem(MEASUREMENT_CONSENT_KEY) !== 'accepted') return;
  } catch {
    return;
  }
  window.dataLayer = window.dataLayer || [];
  window.dataLayer.push({ event: 'sc_guest_session_created' });
}
