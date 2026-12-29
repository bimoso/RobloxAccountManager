// types/window.d.ts
//
// Ambient TypeScript types for `window.api`, the Tauri_Bridge exposed by
// `src-tauri/preload.js` (injected by Tauri at document-start).
//
// This declaration mirrors EVERY member of `window.api` defined in
// `src-tauri/preload.js` — same names, same parameter order, no additions, removals,
// or renames (Requirements 2.1, 2.2, 2.4). The React_Frontend adds types only;
// it never reimplements the IPC layer. `preload.js` remains the single source
// of truth for command names and parameter shapes.

import type {
  Account,
  AccountCredential,
  Package,
  Settings,
  GenHistoryEntry,
  RobloxInstallation,
  RobloxProtocolState,
  RobloxRelease,
  RobloxDeployment,
  RobloxDeploymentProgress,
  RobloxClientsSnapshot,
  WeaoPayload,
} from './models';

/** Handle returned by an event subscription; call it to unsubscribe (Tauri's `UnlistenFn`). */
export type UnlistenFn = () => void;

/** Response of `browser_copy_cookies_bulk` (bulk Copy Cookie with one write). */
export interface CopyCookiesBulkResult {
  total: number;
  copied: number;
  failedIds: string[];
}

/** Response of `roblox_get_avatar_thumbnails` (documented shape in preload.js). */
export interface AvatarThumbnailsResponse {
  data: Array<{ targetId: number; state: string; imageUrl: string }>;
}

/** One entry of the `roblox_get_presence` response (userPresenceType: 0/1/2/3). */
export interface RobloxUserPresence {
  userPresenceType: number;
  placeId: number | null;
  rootPlaceId: number | null;
  gameId: string | null;
  universeId: number | null;
  lastLocation: string;
  userId: number;
}

/** Response of `roblox_get_presence` (documented shape in preload.js). */
export interface PresenceResponse {
  userPresences: RobloxUserPresence[];
}

/** Response of `roblox_game_details` (documented shape in preload.js). */
export interface GameDetails {
  ok: boolean;
  name?: string;
  creator?: string;
  universeId?: number;
  playing?: number;
  iconUrl?: string;
}

/** Renderer-facing result returned by the `roblox_launch` Tauri command. */
export interface LaunchResult {
  success: boolean;
  error?: string;
}

/**
 * Result of the `roblox_arrange_windows` Tauri command: how many Roblox client
 * windows were detected and how many were actually moved into the grid.
 */
export interface ArrangeOutcome {
  found: number;
  placed: number;
}

/**
 * The exact `window.api` surface built by `src-tauri/preload.js`. Every member below
 * corresponds one-to-one, in order, to a member of that object.
 */
export interface TauriApi {
  // ── Window controls ──
  minimize: () => Promise<void>;
  maximize: () => Promise<void>;
  close: () => Promise<void>;

  // ── Account_Store ──
  loadAccounts: () => Promise<Account[]>;
  addAccount: (a: Account) => Promise<Account>;
  importCredentials: (entries: AccountCredential[]) => Promise<Account[]>;
  removeAccount: (id: string) => Promise<void>;
  updateAccount: (id: string, data: Partial<Account>) => Promise<Account>;
  reorderAccounts: (ids: string[]) => Promise<void>;
  /** Result of `accounts_export_encrypted` (`null` when the dialog was cancelled). */
  exportAccountsEncrypted: (
    passphrase: string,
  ) => Promise<{ path: string; count: number } | null>;
  /** Result of `accounts_import_encrypted` (`null` when the dialog was cancelled). */
  importAccountsEncrypted: (
    passphrase: string,
  ) => Promise<{ path: string; added: number; skipped: number } | null>;

  // ── Packages ──
  loadPackages: () => Promise<Package[]>;
  savePackages: (packages: Package[]) => Promise<boolean>;

  // ── Roblox launch / process control ──
  validateCookie: (cookie: string) => Promise<unknown>;
  /**
   * Resolve moderation details for an account by username via public endpoints.
   * Resolves `{ found, userId?, displayName?, terminated }` — `terminated: true`
   * is a permanent ban; `false` on a moderated account means temporary.
   */
  moderationInfo: (username: string) => Promise<unknown>;
  /**
   * Generate an account via BloxGen, server-side (the webview blocks a direct
   * `fetch` to `core.bloxgen.net` under CORS). Resolves
   * `{ status, body }` — the HTTP status plus the parsed API response, so the
   * caller can surface the API's own `message` on a rejection.
   */
  bloxgenGenerate: (
    apiKey: string,
    accountType: string,
    region?: string,
  ) => Promise<unknown>;
  /** `{ status, body }` from BloxGen's `/api/stock`; body shape parsed by `normalizeBloxGenStock`. */
  bloxgenStock: (apiKey: string) => Promise<unknown>;
  refreshCookie: (cookie: string) => Promise<string>;
  setRobloxVolume: (percent: number) => Promise<void>;
  killAllRoblox: () => Promise<void>;
  killOneRoblox: (id: string) => Promise<void>;
  getRunningCount: () => Promise<number>;
  getWindowCount: () => Promise<number>;
  arrangeWindows: () => Promise<ArrangeOutcome>;
  onAllRobloxClosed: (cb: () => void) => Promise<UnlistenFn>;
  launchRoblox: (id: string, cookie: string, target: string) => Promise<LaunchResult>;
  openExternal: (url: string) => Promise<void>;
  openLogsFolder: () => Promise<void>;
  /** `fresh: true` waits for a full scan; otherwise the cached sweep answers. */
  getRobloxClientsSnapshot: (fresh?: boolean) => Promise<RobloxClientsSnapshot>;
  scanRobloxInstallations: () => Promise<RobloxInstallation[]>;
  addRobloxCustomPreset: (path: string, displayName?: string | null) => Promise<RobloxInstallation>;
  removeRobloxCustomPreset: (installationId: string) => Promise<boolean>;
  getRobloxProtocolState: () => Promise<RobloxProtocolState>;
  activateRobloxProtocol: (installationId: string) => Promise<RobloxProtocolState>;
  restoreRobloxProtocol: () => Promise<RobloxProtocolState>;
  getLatestRobloxRelease: (channel?: string | null) => Promise<RobloxRelease>;
  listRobloxDeployments: () => Promise<RobloxDeployment[]>;
  installRobloxDeployment: (
    operationId: string,
    channel?: string | null,
    versionGuid?: string | null,
  ) => Promise<RobloxDeployment>;
  cancelRobloxDeployment: (operationId: string) => Promise<boolean>;
  onRobloxDeploymentProgress: (
    cb: (payload: RobloxDeploymentProgress) => void,
  ) => Promise<UnlistenFn>;
  /** Fires when the roblox:// handlers are rewritten outside this app. */
  onRobloxProtocolChanged: (cb: () => void) => Promise<UnlistenFn>;
  onRobloxInstallationsChanged: (cb: () => void) => Promise<UnlistenFn>;

  // ── Settings_Store ──
  loadSettings: () => Promise<Settings>;
  saveSettings: (data: Partial<Settings>) => Promise<boolean>;
  saveDonutToken: (t: string) => Promise<boolean>;

  // ── Encryption_Scheme ──
  encStatus: () => Promise<{ mode: 'setup' | 'locked' | 'unlocked' }>;
  encUnlock: (pass: string) => Promise<boolean>;
  encSetKey: (pass: string) => Promise<boolean>;

  // ── Native_Helper status ──
  multiInstanceStatus: () => Promise<boolean>;
  antiAfkStatus: () => Promise<boolean>;

  // ── Generator history ──
  readGenHistory: () => Promise<GenHistoryEntry[]>;
  writeGenHistory: (list: GenHistoryEntry[]) => Promise<boolean>;
  clearGenHistory: () => Promise<boolean>;

  // ── Fast flags / FPS cap ──
  readFFlags: () => Promise<unknown>;
  writeFFlags: (flags: unknown) => Promise<boolean>;
  readFpsCap: () => Promise<number>;
  writeFpsCap: (cap: number) => Promise<boolean>;

  // ── Push events ──
  onRobloxClosed: (cb: (accountId: string) => void) => Promise<UnlistenFn>;
  onRobloxCount: (cb: (count: number) => void) => Promise<UnlistenFn>;
  onLogEntry: (cb: (payload: unknown) => void) => Promise<UnlistenFn>;

  // ── Roblox metadata ──
  getRobloxVersion: () => Promise<string>;
  getGameName: (placeId: string, cookie: string) => Promise<string>;
  getAvatarThumbnails: (userIds: Array<string | number>) => Promise<AvatarThumbnailsResponse>;
  robloxApiGet: (url: string) => Promise<unknown>;
  /** Published Roblox client versions (`current` + `future`) from weao.xyz. */
  weaoVersions: (force: boolean) => Promise<WeaoPayload>;
  /** The weao.xyz executor catalog with each entry's update status. */
  weaoExploits: (force: boolean) => Promise<WeaoPayload>;
  getPresence: (userIds: Array<string | number>, cookie: string) => Promise<PresenceResponse>;
  getGameDetails: (placeId: string, cookie: string) => Promise<GameDetails>;
  sendFriendRequest: (cookie: string, targetUserId: string | number) => Promise<unknown>;
  changePassword: (cookie: string, currentPassword: string, newPassword: string) => Promise<unknown>;
  changeDisplayName: (cookie: string, userId: string | number, newDisplayName: string) => Promise<unknown>;
  quickLogin: (cookie: string, code: string) => Promise<unknown>;

  chromeOpen: () => Promise<void>;
  chromeOpenAccount: (accountId: string, destination: string, username?: string) => Promise<void>;
  copyAccountCookie: (id: string) => Promise<unknown>;
  copyAccountCookiesBulk: (ids: string[]) => Promise<CopyCookiesBulkResult>;
}

declare global {
  interface Window {
    api: TauriApi;
  }
}
