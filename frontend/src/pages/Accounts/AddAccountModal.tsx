import {
  useEffect,
  useId,
  useMemo,
  useState,
  type CSSProperties,
} from 'react';
import {
  Check,
  CircleAlert,
  Cookie,
  Globe2,
  KeyRound,
  LogIn,
} from 'lucide-react';
import { Button } from '@/components/Button';
import { Modal } from '@/components/Modal';
import { Switch } from '@/components/Switch';
import { ipc } from '@/lib/ipc';
import { openAccountPage, openNamedProfile, lookupBrowserUser } from '@/lib/chrome';
import { useAccountStore } from '@/stores/accountStore';
import { useToastStore } from '@/stores/toastStore';
import { containsUserPass, parseCredentials } from './credentialImport';
import { getPersisted, PERSISTENCE_KEYS, setPersisted } from '@/lib/persistence';
import { useTranslation } from '@/i18n/useTranslation';
import type { Account } from '@/types/models';
import {
  buildAccountToAdd,
  normalizeValidation,
  parseCookieLines,
  processBatchCookies,
  type BatchProgressEvent,
  type BatchSummary,
} from './addAccount';
import './AddAccountModal.css';

/**
 * Props for {@link AddAccountModal}.
 */
export interface AddAccountModalProps {
  /** Whether the modal is open. */
  open: boolean;
  /** Called when the user dismisses the modal. */
  onClose: () => void;
  /** Save a validated cookie account or a local browser profile. */
  onAdd: (account: Account) => Promise<void>;
}

// Never submit a pasted username:password pair as a cookie or a public lookup.
const looksLikeCredentials = (input: string): boolean =>
  input.split(/\r?\n/).some((line) => /^[^|:\s]+:/.test(line.trim()));

function batchTone(summary: BatchSummary): 'clean' | 'mixed' {
  return summary.failures.length === 0 ? 'clean' : 'mixed';
}

/**
 * Meter fill expressed as a `--fill` scale factor for `.acc-meter__fill`, which
 * animates `transform: scaleX()` rather than `width`.
 */
function meterStyle(ratio: number): CSSProperties {
  return { '--fill': Math.max(0, Math.min(1, ratio)) } as CSSProperties;
}

export function AddAccountModal({
  open,
  onClose,
  onAdd,
}: AddAccountModalProps): JSX.Element {
  const titleId = useId();
  const { t } = useTranslation();
  const [method, setMethod] = useState<'browser' | 'credentials' | 'cookie'>('browser');
  const [credentialText, setCredentialText] = useState('');
  const parsed = useMemo(() => parseCredentials(credentialText), [credentialText]);
  const importCredentials = useAccountStore(state => state.importCredentials);
  const showSuccess = useToastStore(state => state.showSuccess);
  const showError = useToastStore(state => state.showError);
  const [username, setUsername] = useState('');
  const [setupHint, setSetupHint] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [acceptModerated, setAcceptModerated] = useState(
    () => getPersisted<boolean>(PERSISTENCE_KEYS.acceptModerated) === true,
  );
  const toggleModerated = (next: boolean): void => {
    setAcceptModerated(next);
    setPersisted(PERSISTENCE_KEYS.acceptModerated, next);
  };

  // ── Unified cookie tab state (one line or many) ──
  const [cookieText, setCookieText] = useState('');
  const [cookiesRunning, setCookiesRunning] = useState(false);
  const [cookiesProgress, setCookiesProgress] = useState<BatchProgressEvent | null>(null);
  const [cookiesSummary, setCookiesSummary] = useState<BatchSummary | null>(null);

  useEffect(() => {
    if (open) setMethod('browser');
    setUsername('');
    setCredentialText('');
    setSetupHint(false);
    setError('');
    setPending(false);
    setCookieText('');
    setCookiesRunning(false);
    setCookiesProgress(null);
    setCookiesSummary(null);
  }, [open]);

  const name = username.trim().replace(/^@/, '');
  const validName = /^[a-zA-Z0-9_]{1,20}$/.test(name);
  const busy = pending || cookiesRunning;

  const startLogin = async (setup = false): Promise<void> => {
    if (!validName || busy) return;
    setPending(true);
    setError('');
    try {
      const user = await lookupBrowserUser(name);
      if (!user) {
        setError(t('accounts.add.notFound'));
        return;
      }
      const failure = await openAccountPage({ id: '', ...user }, setup ? 'setup' : 'login');
      if (failure === 'chrome.cancelled') return;
      if (failure) {
        setError(t(failure));
        return;
      }
      if (setup) {
        setSetupHint(true);
        return;
      }
      // A successful browser launch creates a local profile entry. It does
      // not establish an authenticated Roblox identity or refresh a RAM cookie.
      try {
        await onAdd({
          id: '', ...user, nickname: '', cookie: '', browserOnly: true,
          createdAt: '', lastUsed: null, donutProfileId: null, donutProfilePendingDelete: false,
        });
        onClose();
      } catch { setError(t('accounts.add.saveFailed')); }
    } catch {
      setError(t('accounts.add.lookupFailed'));
    } finally {
      setPending(false);
    }
  };

  const showImport = (text: string): void => {
    setMethod('credentials');
    setCredentialText(text);
    setUsername('');
    setCookieText('');
    setError('');
    setSetupHint(false);
    setCookiesSummary(null);
  };

  const singleName = parsed.entries.length === 1 ? parsed.entries[0].username : '';

  const saveCredentials = async (openProfile = false): Promise<void> => {
    if (busy || parsed.invalid || !parsed.entries.length || (openProfile && !singleName)) return;
    setPending(true);
    setError('');
    let added: number;
    try {
      added = await importCredentials(parsed.entries);
    } catch {
      setError(t('accounts.import.failed'));
      setPending(false);
      return;
    }
    // The vault write is complete. A failed browser launch must not trigger a second import.
    const summary = t('accounts.import.done', { added, skipped: parsed.entries.length - added });
    setCredentialText('');
    setPending(false);
    onClose();
    showSuccess(summary);
    if (!openProfile) return;
    const failure = await openNamedProfile(singleName, 'login');
    if (failure === 'chrome.cancelled') return;
    if (failure) showError(`${summary} ${t(failure)}`);
    else showSuccess(t('chrome.continue', { name: singleName }));
  };

  const submitCookies = async (): Promise<void> => {
    if (busy || invalidCookieInput) return;
    const cookies = parseCookieLines(cookieText);
    setCookiesSummary(null);
    if (cookies.length === 0) {
      setCookiesProgress(null);
      return;
    }
    setCookiesRunning(true);
    setCookiesProgress({ index: 0, total: cookies.length, cookie: cookies[0], phase: 'validating' });
    const summary = await processBatchCookies(cookies, {
      validate: async (cookie) => normalizeValidation(await ipc.validateCookie(cookie)),
      add: async (validation, cookie) => {
        await onAdd(buildAccountToAdd(validation, cookie, { moderated: validation.moderated }));
      },
      onProgress: (event) => setCookiesProgress(event),
      acceptModerated,
    });
    setCookiesProgress(null);
    setCookiesRunning(false);

    // Preserve the fast one-cookie path: a single successful line closes the
    // modal immediately. Multi-line and failed runs stay open with a summary.
    if (cookies.length === 1 && summary.added === 1 && summary.failures.length === 0) {
      setCookieText('');
      onClose();
      return;
    }
    setCookiesSummary(summary);
  };

  const invalidCookieInput = containsUserPass(cookieText) || looksLikeCredentials(cookieText);
  const cookieCount = invalidCookieInput ? 0 : parseCookieLines(cookieText).length;

  return (
    <Modal open={open} onClose={() => { if (!busy) onClose(); }} titleId={titleId} size="md">
      <div className="fm-root addacc">
        <div className="fm-head">
          <h2 id={titleId} className="fm-title">
            {t('accounts.add.heading')}
          </h2>
          <p className="fm-hint">
            {t(method === 'credentials' ? 'accounts.import.hint' : method === 'browser' ? 'accounts.add.manualHint' : 'accounts.add.cookieHint')}
          </p>
        </div>

        <div className="acc-seg" role="group" aria-label={t('accounts.add.method')}>
          {(['browser', 'credentials', 'cookie'] as const).map((option) => (
            <button
              key={option}
              type="button"
              className="acc-seg__tab"
              aria-pressed={method === option}
              disabled={busy}
              onClick={() => {
                if (method === option) return;
                setMethod(option);
                setError('');
                setCookieText('');
                setCredentialText('');
                setCookiesSummary(null);
              }}
            >
              {option === 'credentials' ? <KeyRound size={15} /> : option === 'browser' ? <Globe2 size={15} /> : <Cookie size={15} />}
              {option === 'credentials' ? 'User:Pass' : option === 'browser' ? 'Chrome' : 'Cookies'}
            </button>
          ))}
        </div>

        {method === 'credentials' ? (
          <form className="addacc__panel" onSubmit={event => { event.preventDefault(); void saveCredentials(); }}>
            <label className="fm-field">
              {t('accounts.import.label')}
              <textarea
                autoFocus
                className="fm-textarea addacc__credentials"
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                value={credentialText}
                disabled={pending}
                placeholder="User1:Pass1, User2:Pass2"
                onChange={event => { setCredentialText(event.target.value); setError(''); }}
              />
            </label>
            {parsed.invalid && <p className="fm-error" role="alert">{t('accounts.import.invalid', { entry: parsed.invalid })}</p>}
            {error && <p className="fm-error" role="alert">{error}</p>}
            {parsed.entries.length > 0 && (
              <p className="fm-hint">
                {singleName ? t('accounts.import.openHint', { name: singleName }) : t('accounts.import.listHint')}
              </p>
            )}
            <div className="fm-footer addacc__import-actions">
              <Button variant="secondary" disabled={pending} onClick={onClose}>{t('launch.cancel')}</Button>
              <Button type="submit" variant={singleName ? 'secondary' : 'primary'} disabled={pending || !parsed.entries.length}>
                {t('accounts.import.save', { count: parsed.entries.length })}
              </Button>
              {singleName && (
                <Button disabled={pending} onClick={() => void saveCredentials(true)}>
                  <LogIn size={15} aria-hidden="true" />
                  {t('accounts.import.open')}
                </Button>
              )}
            </div>
          </form>
        ) : method === 'browser' ? (
          <form
            className="addacc__panel"
            onSubmit={(event) => {
              event.preventDefault();
              void startLogin();
            }}
          >
            <label className="fm-field">
              {t('accounts.add.username')}
              <input
                type="text"
                className="fm-input"
                autoComplete="off"
                spellCheck={false}
                placeholder="@Roblox"
                value={username}
                disabled={pending}
                onPaste={event => {
                  const text = event.clipboardData.getData('text');
                  if (containsUserPass(text)) { event.preventDefault(); showImport(text); }
                }}
                onChange={(event) => {
                  const input = event.target.value;
                  setSetupHint(false);
                  if (containsUserPass(input)) {
                    showImport(input);
                  } else if (input.includes(':')) {
                    setUsername('');
                    setError(t('accounts.add.noPasswords'));
                  } else {
                    setUsername(input);
                    setError('');
                  }
                }}
              />
            </label>
            <div>
              <Button size="sm" variant="secondary" disabled={!validName || pending} onClick={() => void startLogin(true)}>
                {t('chrome.setup')}
              </Button>
              {setupHint && <p className="fm-hint" role="status">{t('chrome.setupHint')}</p>}
            </div>
            {(error || (name && !validName)) && (
              <p className="fm-error" role="alert">{error || t('accounts.add.nameOnly')}</p>
            )}
            <div className="fm-footer">
              <Button variant="secondary" disabled={pending} onClick={onClose}>{t('launch.cancel')}</Button>
              <Button type="submit" disabled={!validName || pending}>
                {pending ? <span className="rk-spin" /> : <LogIn size={15} />}
                {t('accounts.add.signIn')}
              </Button>
            </div>
          </form>
        ) : (
          <div className="addacc__panel">
            <label className="rk-panel addacc__moderated">
              <Switch
                checked={acceptModerated}
                onChange={toggleModerated}
                aria-label={t('accounts.add.moderatedAria')}
              />
              <span>
                <strong>Aceptar cuentas moderadas</strong>
                <small>Añade la cuenta aunque Roblox la marque como moderada.</small>
              </span>
            </label>

            <label className="fm-field">
              Cookie(s) de Roblox
              <textarea
                className="fm-textarea"
                value={cookieText}
                placeholder={t('accounts.add.cookiePlaceholder')}
                onChange={(event) => {
                  setCookieText(event.target.value);
                  setCookiesSummary(null);
                  setError('');
                }}
                onPaste={(event) => {
                  const text = event.clipboardData.getData('text');
                  if (containsUserPass(text)) {
                    event.preventDefault();
                    showImport(text);
                  } else if (looksLikeCredentials(text)) {
                    event.preventDefault();
                    setError(t('accounts.add.noPasswords'));
                  }
                }}
                disabled={cookiesRunning}
              />
            </label>

            {(error || invalidCookieInput) && (
              <p className="fm-error" role="alert">{error || t('accounts.add.noPasswords')}</p>
            )}
            {!error && !cookiesRunning && !cookiesSummary && cookieCount > 0 && (
              <p className="acc-meter__label">
                <span className="addacc__count u-num">{cookieCount}</span>{' '}
                {cookieCount === 1 ? 'cookie detectada.' : 'cookies detectadas.'}
              </p>
            )}

            {cookiesRunning && cookiesProgress && (
              <div className="acc-meter">
                <div className="acc-meter__track" aria-hidden="true">
                  <div
                    className="acc-meter__fill"
                    style={meterStyle(
                      cookiesProgress.total > 0 ? cookiesProgress.index / cookiesProgress.total : 0,
                    )}
                  />
                </div>
                <p className="acc-meter__label">
                  Procesando cookie <strong className="u-num">{cookiesProgress.index + 1}</strong> de{' '}
                  <span className="u-num">{cookiesProgress.total}</span> (
                  {cookiesProgress.phase === 'validating' ? 'validando' : 'añadiendo'})…
                </p>
              </div>
            )}

            {cookiesSummary && (
              <div className="rk-panel acc-summary" data-tone={batchTone(cookiesSummary)}>
                <div className="acc-summary__head">
                  {cookiesSummary.failures.length === 0 ? <Check size={16} /> : <CircleAlert size={16} />}
                  Se añadieron {cookiesSummary.added} de {cookiesSummary.total} cuentas.
                </div>
                {cookiesSummary.failures.length > 0 && (
                  <ul className="acc-summary__failures">
                    {cookiesSummary.failures.map((failure) => (
                      <li key={failure.index}>{failure.reason}</li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            <div className="fm-footer">
              <Button variant="secondary" onClick={onClose} disabled={cookiesRunning}>
                {cookiesSummary ? 'Cerrar' : 'Cancelar'}
              </Button>
              <Button
                variant="primary"
                onClick={() => void submitCookies()}
                disabled={cookiesRunning || cookieCount === 0 || Boolean(error)}
              >
                {cookiesRunning
                  ? 'Procesando…'
                  : cookieCount === 1
                    ? 'Añadir cuenta'
                    : 'Añadir cuentas'}
              </Button>
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}
