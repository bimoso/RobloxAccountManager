/**
 * Application root — the top-level composition that ties the app shell together
 * (task 29.6).
 *
 * Responsibilities:
 *
 * 1. Startup sequence (runs once on mount):
 *    - Apply the resolved startup theme to `<body>` via {@link initTheme}
 *      (Requirement 27.2 — restore the persisted UI preference before paint).
 *    - Run the Encryption_Gate init ({@link useEncryptionGateStore.init}), which
 *      invokes `enc_status` BEFORE `accounts_load` (Requirement 7.1) and routes
 *      to the setup / unlock / bypass transition.
 *    - Subscribe the event-driven stores: the session-log feed
 *      ({@link useLogStore.subscribe} → `log://entry`) and the Roblox
 *      close-instance events ({@link useAccountStore.subscribeToCloseEvents} →
 *      `roblox://closed` / `roblox://all-closed`). Both are torn down on unmount.
 *
 * 2. Encryption_Gate gating: while the gate withholds access (`accessGranted`
 *    is false — modes "checking" / "setup" / "locked") the page content is not
 *    rendered and the {@link EncryptionGate} modal blocks the rest of the app
 *    (Requirements 7.2, 7.3). When the gate grants access — "unlocked" or the
 *    "bypassed" path (Requirements 7.4, 7.7) — the account list is loaded into
 *    the Account_Store and the pages become accessible.
 *
 * 3. Shell layout: the custom {@link TitleBar}, the {@link Sidebar}, and the
 *    {@link PageRouter} (the animated page host), plus the singleton
 *    {@link Toast} container so IPC error toasts render (Requirements 2.5–2.7).
 *
 * 4. Real-time presence polling ({@link usePresencePolling}) over the loaded
 *    accounts, feeding the Presence_Store (Requirement 26).
 *
 * 5. Idle warm-up of the caches the slowest pages read from, and the
 *    Ctrl+1..Ctrl+8 page shortcuts over {@link NAV_PAGES}.
 *
 * Launch-metadata / localStorage parity (Requirements 27.2, 28.1) is owned by
 * the individual stores and `lib/persistence.ts`; this component only ensures
 * those stores are mounted and their startup hooks fire.
 */
import { useCallback, useEffect, useState } from 'react';
import { TitleBar } from './components/TitleBar';
import { Sidebar } from './components/Sidebar';
import { CommandPalette } from './components/CommandPalette';
import { PageRouter } from './components/PageRouter';
import { LaunchModalHost } from './components/LaunchModalHost';
import { ChromeSetupDialog } from './components/ChromeSetupDialog';
import { EncryptionGate } from './components/EncryptionGate';
import { Toast } from './components/Toast';
import { useEncryptionGateStore } from './stores/encryptionGateStore';
import { useAccountStore } from './stores/accountStore';
import { useLogStore } from './stores/logStore';
import { initTheme } from './stores/themeStore';
import { initLanguage } from './stores/languageStore';
import { useShellStore } from './stores/shellStore';
import { NAV_PAGES, useNavigationStore, type PageId } from './stores/navigationStore';
import { usePresencePolling } from './hooks/usePresencePolling';
import { useHotkey } from './hooks/useHotkey';
import { ipc } from './lib/ipc';
import { loadClientsSnapshot } from './lib/clientsSnapshotCache';
import { schedulePrefetch } from './lib/prefetch';
import { installAliveSurface } from './lib/aliveSurface';
import './App.css';

/**
 * How many sidebar entries get a Ctrl+<digit> shortcut.
 *
 * Capped rather than derived from `NAV_PAGES.length` so a ninth page added
 * later cannot silently claim Ctrl+9 — and Ctrl+0 has no sensible meaning here.
 */
const PAGE_HOTKEY_COUNT = 8;

/** Props for {@link PageHotkey}. */
interface PageHotkeyProps {
  /** The page to activate when the shortcut fires. */
  readonly pageId: PageId;
  /** The digit key, as a 1-based position in the sidebar list. */
  readonly ordinal: number;
}

/**
 * Binds one `Ctrl+<ordinal>` shortcut to one page. Renders nothing.
 *
 * One component per shortcut rather than a loop inside {@link App}: `useHotkey`
 * takes a single combo, and calling a hook in a loop is exactly what the rules
 * of hooks forbid. Giving each binding its own component keeps the hook count
 * of every instance fixed at one while the list itself stays data-driven.
 */
function PageHotkey({ pageId, ordinal }: PageHotkeyProps): null {
  const navigate = useNavigationStore((state) => state.navigate);
  const go = useCallback(() => navigate(pageId), [navigate, pageId]);
  useHotkey({ key: String(ordinal), ctrlOrMeta: true }, go);
  return null;
}

/** Keep roster updates out of the shell and its retained page tree. */
function PresencePolling(): null {
  const accounts = useAccountStore((state) => state.accounts);
  const userIds = accounts.map((account) => account.userId);
  const cookies = accounts.map((account) => account.cookie).filter(Boolean);
  usePresencePolling(userIds, cookies);
  return null;
}

/**
 * The composed application shell. See the module docblock for the full startup
 * sequence and gating contract.
 */
export default function App(): JSX.Element {
  const accessGranted = useEncryptionGateStore((state) => state.accessGranted);
  const railCollapsed = useShellStore((state) => state.railCollapsed);
  const toggleRail = useShellStore((state) => state.toggleRail);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const openPalette = useCallback(() => setPaletteOpen(true), []);
  const closePalette = useCallback(() => setPaletteOpen(false), []);
  // Ctrl+K / Cmd+K is the one binding every command palette answers to, so it
  // is bound unconditionally rather than behind the encryption gate: reaching
  // for it and getting nothing is worse than a palette with an empty roster.
  useHotkey({ key: 'k', ctrlOrMeta: true }, openPalette);
  // Ctrl+B collapses the navigation rail to icons and back.
  useHotkey({ key: 'b', ctrlOrMeta: true }, toggleRail);

  // ── Living surface (styles/alive.css) ──
  // One delegated pointer listener drives the hover rail and the specular
  // sheen for every surface in the app. Installed here rather than per page so
  // no page can forget it, and torn down on unmount so a StrictMode
  // double-mount leaves nothing behind.
  useEffect(() => installAliveSurface(), []);

  // ── Startup sequence (once) ──
  // Apply the persisted theme, run the Encryption_Gate init (enc_status before
  // accounts_load — Req 7.1), and subscribe the event-driven stores. The store
  // subscriptions each resolve to an unlisten handle that is torn down on
  // unmount; `cancelled` guards against a subscription resolving after unmount
  // (e.g. React 18 StrictMode's mount/unmount/remount in development).
  useEffect(() => {
    initTheme();
    initLanguage();
    void useEncryptionGateStore.getState().init();

    let cancelled = false;
    let unlistenLog: (() => void) | undefined;
    let unlistenClose: (() => void) | undefined;

    void useLogStore
      .getState()
      .subscribe()
      .then((unlisten) => {
        if (cancelled) {
          unlisten();
        } else {
          unlistenLog = unlisten;
        }
      })
      .catch(() => {
        // Subscribing to `log://entry` is best-effort; a failure just means the
        // Logs page shows no live entries this session.
      });

    void useAccountStore
      .getState()
      .subscribeToCloseEvents()
      .then((unlisten) => {
        if (cancelled) {
          unlisten();
        } else {
          unlistenClose = unlisten;
        }
      })
      .catch(() => {
        // Best-effort: without the close-event subscription the launched
        // indicators simply will not clear on instance close this session.
      });

    return () => {
      cancelled = true;
      unlistenLog?.();
      unlistenClose?.();
    };
  }, []);

  // The gate populates Account_Store on its access-granting transition.
  // Only optional cache warm-ups belong here; a second load duplicates disk
  // reads, decryption and IPC serialization during startup.
  useEffect(() => {
    if (!accessGranted) {
      return;
    }
    // Warm the *backend* caches rather than any page's own module state: an
    // `ipc` + `lib/` warm-up is what lets the shell prefetch for Settings and
    // WEAO without importing anything out of `pages/**`, which the cross-page
    // layering forbids. Each warm-up gets its own idle slot so one that throws
    // — including a partially mocked `ipc` under test — cannot starve the rest.
    const cancels = [
      schedulePrefetch(() => loadClientsSnapshot().catch(() => undefined)),
      schedulePrefetch(() => ipc.weaoVersions(false).catch(() => undefined)),
      schedulePrefetch(() => ipc.weaoExploits(false).catch(() => undefined)),
    ];
    return () => {
      for (const cancel of cancels) cancel();
    };
  }, [accessGranted]);

  return (
    <div
      className="app-shell"
      data-rail={railCollapsed ? 'collapsed' : 'expanded'}
    >
      <TitleBar onOpenPalette={openPalette} />
      <div className="app-body">
        <Sidebar />
        <main className="app-content">
          {/* Page content is gated on access: nothing behind the gate is
              rendered until the Encryption_Gate grants access (Req 7.2, 7.3). */}
          {accessGranted ? <PageRouter /> : null}
        </main>
      </div>

      {accessGranted ? <><PresencePolling /><LaunchModalHost /><ChromeSetupDialog /></> : null}

      {/* The Encryption_Gate modal overlays and blocks the entire app while it
          is open; it renders nothing once access is granted (Req 7.2–7.4). */}
      <EncryptionGate />

      {/* One keystroke to every page, account, theme and app action. Rendered
          outside the gate so Ctrl+K is never a dead key. */}
      <CommandPalette open={paletteOpen} onClose={closePalette} />

      {/* Singleton toast host for IPC success/error notifications (Req 2.5–2.7). */}
      <Toast />

      {/* Ctrl+1..Ctrl+8 jump straight to a sidebar page. Rendered only behind
          the gate, since there is no page to reach while it is closed. Ctrl+R
          and F5 are deliberately left alone: they reload the webview, and
          stealing them would cost the only escape hatch from a wedged UI. */}
      {accessGranted
        ? NAV_PAGES.slice(0, PAGE_HOTKEY_COUNT).map((page, index) => (
            <PageHotkey key={page.id} pageId={page.id} ordinal={index + 1} />
          ))
        : null}
    </div>
  );
}
