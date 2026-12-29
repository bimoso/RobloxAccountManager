import { useState } from 'react';
import { Globe2 } from 'lucide-react';
import { Button } from '@/components/Button';
import type { MessageKey } from '@/i18n';
import { useTranslation } from '@/i18n/useTranslation';
import { openChrome } from '@/lib/chrome';

/** Open the general RAM profile in system-installed Google Chrome. */
export function ChromePanel(): JSX.Element {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<MessageKey | null>(null);

  /** Keep the control disabled until the native launch check finishes. */
  async function launch() {
    setBusy(true);
    setError(null);
    setError(await openChrome());
    setBusy(false);
  }

  return (
    <section className="rk-panel set-panel" aria-busy={busy} aria-label="Chrome">
      <div className="rk-panel__head">
        <span className="set-icon" data-tone="accent"><Globe2 size={15} aria-hidden="true" /></span>
        <div className="set-head__text">
          <h2 className="rk-panel__title">Chrome</h2>
        </div>
        <Button size="sm" variant="primary" disabled={busy} onClick={() => void launch()}>
          {t(busy ? 'chrome.opening' : 'chrome.open')}
        </Button>
      </div>
      <p className="set-hint">{t('chrome.hint')}</p>
      {error && <p className="set-hint fm-error" role="alert">{t(error)}</p>}
    </section>
  );
}
