const MARKETING_CONSENT_KEY = 'sc-marketing-consent';

declare global {
  interface Window {
    dataLayer?: Array<Record<string, unknown>>;
    fbq?: (...args: unknown[]) => void;
  }
}

export function createMarketingEventId(): string | undefined {
  try {
    if (window.localStorage.getItem(MARKETING_CONSENT_KEY) !== 'accepted') return undefined;
  } catch {
    return undefined;
  }
  return window.crypto?.randomUUID?.();
}

export function trackGuestSessionCreated(eventId: string | undefined): void {
  if (!eventId) return;
  try {
    if (window.localStorage.getItem(MARKETING_CONSENT_KEY) !== 'accepted') return;
  } catch {
    return;
  }
  window.fbq?.('trackCustom', 'GuestSessionCreated', {}, { eventID: eventId });
  window.dataLayer = window.dataLayer || [];
  window.dataLayer.push({ event: 'sc_guest_session_created' });
}
