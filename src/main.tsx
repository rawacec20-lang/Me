import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App.tsx';
import './index.css';

if (typeof window !== 'undefined') {
  (window as unknown as { gm_authFailure?: () => void }).gm_authFailure = () => {
    window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
  };
  const origError = console.error;
  console.error = (...args: unknown[]) => {
    origError.apply(console, args);
    const msg = args.map((a) => String(a)).join(' ');
    if (msg.includes('OverQuotaMapError') || msg.includes('QuotaExceededError')) {
      window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
    }
  };
}

const isNativeApkOrigin =
  typeof window !== 'undefined' && window.location.hostname === 'echomesh.local';

if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
  if (import.meta.env.PROD && !isNativeApkOrigin) {
    try {
      registerSW({
        immediate: true,
        onRegisterError: () => {
          // Ignore SW errors in restricted WebViews or private browsing
        },
      });
    } catch {
      // Keep app booting even if SW registration fails
    }
  } else {
    void navigator.serviceWorker
      .getRegistrations()
      .then((regs) =>
        Promise.all(
          regs
            .filter((r) => r.active?.scriptURL.includes('dev-sw') || r.installing?.scriptURL.includes('dev-sw') || r.waiting?.scriptURL.includes('dev-sw'))
            .map((r) => r.unregister())
        )
      )
      .catch(() => {});
  }
}

const rootEl = document.getElementById('root');
if (rootEl) {
  createRoot(rootEl).render(<App />);
}
