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
    stylesheet.href = '/marketing-consent.css?v=compact-consent-1';
    document.head.appendChild(stylesheet);

    const backdrop = document.createElement('section');
    backdrop.className = 'sc-consent-backdrop';
    backdrop.setAttribute('aria-label', 'Cookie preferences');
    backdrop.innerHTML = '<div class="sc-consent-card" role="dialog" aria-modal="false" aria-labelledby="sc-consent-title"><div class="sc-consent-heading"><span class="sc-consent-mark" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none"><path d="M12 3.5 19 6v5.3c0 4.2-2.8 7.3-7 9.2-4.2-1.9-7-5-7-9.2V6l7-2.5Z"/><path d="m9 12 2 2 4-4"/></svg></span><div><p class="sc-consent-kicker">YOUR PRIVACY</p><h2 id="sc-consent-title">Your privacy, your call.</h2></div></div><div class="sc-consent-copy"><p>Allow optional measurement to help us understand visits and new guest sessions. Chat messages and profile details are never shared for ad measurement.</p><details class="sc-consent-details"><summary>What does this include?</summary><p>If allowed, Meta Pixel and Google Tag Manager may receive page views, guest-session sign-ups, and browser, device, or connection details.</p></details><a class="sc-consent-privacy-link" href="/privacy">Read our Privacy Policy</a></div><div class="sc-consent-actions"><button type="button" class="sc-consent-accept">Allow optional <span aria-hidden="true">→</span></button><button type="button" class="sc-consent-reject-link">Not now</button></div></div>';
    const closeConsent = (afterClose) => {
      backdrop.classList.remove('is-visible');
      backdrop.classList.add('is-closing');
      window.setTimeout(() => {
        backdrop.remove();
        if (afterClose) afterClose();
      }, 140);
    };
    backdrop.querySelector('.sc-consent-accept').addEventListener('click', () => {
      try { window.localStorage.setItem(consentKey, 'accepted'); } catch {}
      closeConsent(loadMeasurement);
    });
    backdrop.querySelector('.sc-consent-reject-link').addEventListener('click', () => {
      try { window.localStorage.setItem(consentKey, 'rejected'); } catch {}
      closeConsent(() => {
        if (window.__strangerChatGtmLoaded) window.location.reload();
      });
    });
    document.body.appendChild(backdrop);
    const revealConsent = () => window.requestAnimationFrame(() => backdrop.classList.add('is-visible'));
    stylesheet.addEventListener('load', revealConsent, { once: true });
    window.setTimeout(revealConsent, 250);
  }

  function initialize() {
    if (consent() === 'accepted') loadMeasurement();
    else if (consent() !== 'rejected' && !isAppRoute) showConsent();
    addSettingsLink();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initialize, { once: true });
  else initialize();
})();
