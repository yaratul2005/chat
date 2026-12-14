(() => {
  const containerId = 'GTM-5N5M39JN';
  const metaPixelId = '29571426189184251';
  const consentKey = 'sc-marketing-consent';
  const isAppRoute = /^\/(chat|admin|profile)(\/|$)/.test(window.location.pathname);
  const consent = () => { try { return window.localStorage.getItem(consentKey); } catch { return null; } };

  function loadMetaPixel() {
    if (window.fbq) return;
    const fbq = window.fbq = function () {
      if (fbq.callMethod) fbq.callMethod.apply(fbq, arguments);
      else fbq.queue.push(arguments);
    };
    if (!window._fbq) window._fbq = fbq;
    fbq.push = fbq;
    fbq.loaded = true;
    fbq.version = '2.0';
    fbq.queue = [];
    const script = document.createElement('script');
    script.async = true;
    script.src = 'https://connect.facebook.net/en_US/fbevents.js';
    document.head.appendChild(script);
    fbq('init', metaPixelId);
    if (!isAppRoute) fbq('track', 'PageView');
  }

  function loadMeasurement() {
    loadMetaPixel();
    loadTagManager();
  }

  function loadTagManager() {
    if (window.__strangerChatGtmLoaded) return;
    window.__strangerChatGtmLoaded = true;
    window.dataLayer = window.dataLayer || [];
    window.dataLayer.push({ 'gtm.start': Date.now(), event: 'gtm.js' });
    const script = document.createElement('script');
    script.async = true;
    script.src = `https://www.googletagmanager.com/gtm.js?id=${encodeURIComponent(containerId)}`;
    document.head.appendChild(script);
    if (!isAppRoute) window.dataLayer.push({ event: 'sc_public_page_view', page_path: window.location.pathname });
  }

  function addSettingsLink() {
    if (isAppRoute || document.querySelector('.sc-cookie-settings')) return;
    const footer = document.querySelector('.site-footer, .legal-footer');
    if (!footer) return;
    const link = document.createElement('button');
    link.type = 'button';
    link.className = 'sc-cookie-settings';
    link.textContent = 'Cookie preferences';
    link.addEventListener('click', showConsent);
    const nav = footer.querySelector('nav');
    (nav || footer).appendChild(link);
  }

  function showConsent() {
    if (document.querySelector('.sc-consent-backdrop')) return;
    const stylesheet = document.createElement('link');
    stylesheet.rel = 'stylesheet';
    stylesheet.href = '/marketing-consent.css';
    document.head.appendChild(stylesheet);

    const backdrop = document.createElement('section');
    backdrop.className = 'sc-consent-backdrop';
    backdrop.setAttribute('aria-label', 'Cookie preferences');
    backdrop.innerHTML = '<div class="sc-consent-card" role="dialog" aria-modal="true" aria-labelledby="sc-consent-title"><div class="sc-consent-copy"><p class="sc-consent-kicker">YOUR PRIVACY</p><h2 id="sc-consent-title">Choose optional measurement</h2><p>With your permission, we use Meta and Google measurement tools to understand visits and guest-session sign-ups. These tools may receive browser, device, and connection details. Chat messages and profile details are not sent for ad measurement. <a href="/privacy">Read our Privacy Policy</a>.</p></div><div class="sc-consent-actions"><button type="button" class="sc-consent-reject">Reject optional</button><button type="button" class="sc-consent-accept">Allow measurement</button></div></div>';
    backdrop.querySelector('.sc-consent-accept').addEventListener('click', () => {
      try { window.localStorage.setItem(consentKey, 'accepted'); } catch {}
      backdrop.remove();
      loadMeasurement();
    });
    backdrop.querySelector('.sc-consent-reject').addEventListener('click', () => {
      try { window.localStorage.setItem(consentKey, 'rejected'); } catch {}
      backdrop.remove();
      if (window.__strangerChatGtmLoaded) window.location.reload();
    });
    document.body.appendChild(backdrop);
    backdrop.querySelector('.sc-consent-reject').focus();
  }

  function initialize() {
    if (consent() === 'accepted') loadMeasurement();
    else if (consent() !== 'rejected' && !isAppRoute) showConsent();
    addSettingsLink();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initialize, { once: true });
  else initialize();
})();
