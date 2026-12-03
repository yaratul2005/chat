import { useEffect, useRef } from 'react';

type TurnstileApi = {
  render: (container: HTMLElement, options: {
    sitekey: string;
    action: string;
    callback: (token: string) => void;
    'expired-callback': () => void;
    'error-callback': () => void;
  }) => string;
  remove: (widgetId: string) => void;
};

declare global {
  interface Window { turnstile?: TurnstileApi }
}

type Props = { siteKey: string; action: 'signup' | 'admin_login'; onToken: (token: string) => void; onError?: () => void };

export default function TurnstileWidget({ siteKey, action, onToken, onError }: Props) {
  const container = useRef<HTMLDivElement>(null);
  const callbacks = useRef({ onToken, onError });
  callbacks.current = { onToken, onError };

  useEffect(() => {
    const mount = container.current;
    if (!mount) return;
    let widgetId: string | undefined;
    let disposed = false;
    const render = () => {
      if (disposed || !mount.isConnected || !window.turnstile || widgetId) return;
      try {
        widgetId = window.turnstile.render(mount, {
          sitekey: siteKey,
          action,
          callback: token => callbacks.current.onToken(token),
          'expired-callback': () => callbacks.current.onToken(''),
          'error-callback': () => { callbacks.current.onToken(''); callbacks.current.onError?.(); },
        });
      } catch { callbacks.current.onError?.(); }
    };
    let script = document.querySelector<HTMLScriptElement>('script[data-strangerchat-turnstile]');
    if (!script) {
      script = document.createElement('script');
      script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
      script.async = true;
      script.defer = true;
      script.dataset.strangerchatTurnstile = 'true';
      document.head.appendChild(script);
    }
    const handleError = () => callbacks.current.onError?.();
    script.addEventListener('load', render);
    script.addEventListener('error', handleError);
    render();
    return () => {
      disposed = true;
      script?.removeEventListener('load', render);
      script?.removeEventListener('error', handleError);
      if (widgetId && window.turnstile) window.turnstile.remove(widgetId);
    };
  }, [siteKey, action]);

  return <div className="turnstile-widget" ref={container} aria-label="Cloudflare security check" />;
}
