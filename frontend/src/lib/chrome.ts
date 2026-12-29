import type { MessageKey } from '@/i18n';
import type { Account } from '@/types/models';
import { create } from 'zustand';
import { ipc } from './ipc';

type SetupChoice = 'manual' | 'ready' | 'cancel';
export interface SetupPrompt {
  profile: string;
  username: string;
  finish: (choice: SetupChoice) => void;
}

// Only the public identity belongs here. Never retain an Account or an import.
export const useChromeSetup = create<{ prompt: SetupPrompt | null }>(() => ({ prompt: null }));

function requestSetup(profile: string, username: string): Promise<SetupChoice> {
  if (useChromeSetup.getState().prompt) return Promise.resolve('cancel');
  return new Promise(resolve => {
    const finish = (choice: SetupChoice) => {
      if (useChromeSetup.getState().prompt?.finish !== finish) return;
      useChromeSetup.setState({ prompt: null });
      resolve(choice);
    };
    useChromeSetup.setState({ prompt: { profile, username, finish } });
  });
}

/** Coalesce double-clicks without routing another profile to the wrong window. */
const pending = new Map<string, Promise<MessageKey | null>>();

function launch(key: string, start: () => Promise<void>): Promise<MessageKey | null> {
  const current = pending.get(key);
  if (current) return current;
  const result = start()
    .then(() => null)
    .catch((reason: unknown): MessageKey => {
      switch (reason) {
        case 'missing': return 'chrome.error.missing';
        case 'changed': return 'chrome.error.changed';
        case 'profile': return 'chrome.error.profile';
        case 'place': return 'chrome.error.place';
        case 'assistant':
        case 'setup-required': return 'chrome.error.assistant';
        case 'cancelled': return 'chrome.cancelled';
        case 'not-found': return 'accounts.add.notFound';
        case 'lookup': return 'accounts.add.lookupFailed';
        default: return 'chrome.error.launch';
      }
    })
    .finally(() => { pending.delete(key); });
  pending.set(key, result);
  return result;
}

export function openChromeTool(profile: string, tool: 'setup' | 'passwords'): Promise<MessageKey | null> {
  return launch(JSON.stringify([profile, tool]), () => ipc.chromeOpenAccount(profile, tool));
}

async function openProfile(profile: string, destination: string, username?: string): Promise<void> {
  if (destination !== 'login' || !username) return ipc.chromeOpenAccount(profile, destination);
  if (!/^[a-zA-Z0-9_]{1,20}$/.test(username)) throw 'not-found';
  try {
    await ipc.chromeOpenAccount(profile, 'login', username);
  } catch (reason) {
    if (reason !== 'setup-required' && reason !== 'assistant') throw reason;
    const choice = await requestSetup(profile, username);
    if (choice === 'cancel') throw 'cancelled';
    if (choice === 'manual') return ipc.chromeOpenAccount(profile, 'login');
    await ipc.chromeOpenAccount(profile, 'login', username);
  }
}

/** Start the local browser without passing account data. */
export function openChrome(): Promise<MessageKey | null> {
  return launch('default', () => ipc.chromeOpen());
}

/** The public Roblox ID stays stable across renames and local record merges. */
export async function lookupBrowserUser(requested: string): Promise<{ userId: string; username: string } | null> {
  if (!/^[a-zA-Z0-9_]{1,20}$/.test(requested)) return null;
  const value = await ipc.moderationInfo(requested);
  if (!value || typeof value !== 'object') return null;
  const user = value as { found?: boolean; userId?: string; username?: string };
  if (!user.found || typeof user.userId !== 'string' || !/^[1-9]\d*$/.test(user.userId)) return null;
  const username = user.username ?? requested;
  return typeof username === 'string' && username.toLowerCase() === requested.toLowerCase()
    ? { username, userId: user.userId } : null;
}

/** A local User:Pass entry has a public username but no Roblox ID yet. */
export function openNamedProfile(name: string, destination: string): Promise<MessageKey | null> {
  return launch(JSON.stringify(['lookup', name.toLowerCase(), destination]), async () => {
    const user = await lookupBrowserUser(name).catch(() => { throw 'lookup'; });
    if (!user) throw 'not-found';
    await openProfile(`roblox-${user.userId}`, destination, user.username);
  });
}

export function openAccountPage(
  account: Pick<Account, 'id' | 'userId'> & { username?: string; browserOnly?: boolean },
  destination: string,
): Promise<MessageKey | null> {
  const uid = account.userId?.trim();
  if (!uid && account.browserOnly) {
    return openNamedProfile(account.username ?? '', destination);
  }
  const key = uid ? `roblox-${uid}` : account.id?.trim() ? `local-${account.id}` : '';
  if (!key) return Promise.resolve('chrome.error.profile');
  const username = destination === 'login' ? account.username : undefined;
  return launch(JSON.stringify([key, destination, username]), () => openProfile(key, destination, username));
}

export function isBrowserAccount(account: Account): boolean {
  return account.browserOnly === true && !account.cookie;
}
