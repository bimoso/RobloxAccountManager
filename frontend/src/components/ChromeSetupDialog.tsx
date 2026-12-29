import { useId, useState } from 'react';
import { ArrowUpRight, KeyRound, Puzzle } from 'lucide-react';
import { useTranslation } from '@/i18n/useTranslation';
import type { MessageKey } from '@/i18n';
import { openChromeTool, useChromeSetup, type SetupPrompt } from '@/lib/chrome';
import { Button } from './Button';
import { Modal } from './Modal';
import './ChromeSetupDialog.css';

/** Only shown when the chosen Chrome profile has no current assistant files. */
export function ChromeSetupDialog(): JSX.Element | null {
  const prompt = useChromeSetup(state => state.prompt);
  if (!prompt) return null;
  return <ProfileGuide key={prompt.profile} {...prompt} />;
}

/** Keep setup progress scoped to the Chrome profile that initiated sign-in. */
function ProfileGuide({ profile, username, finish }: SetupPrompt): JSX.Element {
  const titleId = useId();
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [prepared, setPrepared] = useState(false);
  const [error, setError] = useState<MessageKey | null>(null);

  const openTool = async (tool: 'setup' | 'passwords'): Promise<void> => {
    if (busy) return;
    setBusy(true);
    setError(null);
    const failure = await openChromeTool(profile, tool);
    if (failure) setError(failure);
    else if (tool === 'setup') setPrepared(true);
    setBusy(false);
  };

  const cancel = (): void => { if (!busy) finish('cancel'); };
  return (
    <Modal open titleId={titleId} onClose={cancel} size="md">
      <section className="fm-root profile-guide" aria-busy={busy}>
        <header className="fm-head">
          <span className="fm-eyebrow">Roblox · @{username}</span>
          <h2 className="fm-title" id={titleId}>{t('chrome.guide.title')}</h2>
          <p className="fm-hint">{t('chrome.guide.hint')}</p>
        </header>
        <div className="profile-guide__option">
          <Button variant="secondary" disabled={busy} onClick={() => void openTool('passwords')}>
            <KeyRound size={15} aria-hidden="true" />
            {t('chrome.passwords')}
            <ArrowUpRight size={14} aria-hidden="true" />
          </Button>
          <p className="fm-hint">{t('chrome.guide.passwords', { name: username })}</p>
        </div>
        <div className="profile-guide__option">
          <Button variant="secondary" disabled={busy} onClick={() => void openTool('setup')}>
            <Puzzle size={15} aria-hidden="true" />
            {t(prepared ? 'chrome.guide.reopen' : 'chrome.guide.prepare')}
          </Button>
          <p className="fm-hint" role={prepared ? 'status' : undefined}>
            {t(prepared ? 'chrome.guide.steps' : 'chrome.guide.assistant')}
          </p>
        </div>
        {error && <p role="alert" className="fm-error">{t(error)}</p>}
        <footer className="fm-footer">
          <Button variant="ghost" disabled={busy} onClick={cancel}>{t('launch.cancel')}</Button>
          <Button disabled={busy} onClick={() => finish(prepared ? 'ready' : 'manual')}>
            {t(prepared ? 'chrome.guide.ready' : 'chrome.guide.manual')}
          </Button>
        </footer>
      </section>
    </Modal>
  );
}
