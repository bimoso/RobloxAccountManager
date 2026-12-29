import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ipc } from '@/lib/ipc';
import { useAccountStore } from '@/stores/accountStore';
import { Accounts } from './index';
import type { Account } from '@/types/models';
import { AccountCardMenu } from './AccountCardMenu';
import { AccountInspector } from './AccountInspector';
import { openAccountPage } from '@/lib/chrome';

vi.mock('@/lib/ipc', () => ({
  ipc: {
    killOneRoblox: vi.fn(() => Promise.resolve()),
    copyAccountCookie: vi.fn(() => Promise.resolve()),
    removeAccount: vi.fn(() => Promise.resolve()),
    moderationInfo: vi.fn(async () => ({ found: true, username: 'Imported', userId: '501' })),
    chromeOpenAccount: vi.fn(async () => undefined),
  },
}));

const ACCOUNT: Account = {
  id: 'account-1',
  username: 'pointer-user',
  userId: '1001',
  nickname: '',
  cookie: '',
  createdAt: '2024-01-01T00:00:00.000Z',
  lastUsed: null,
  donutProfileId: null,
  donutProfilePendingDelete: false,
};

describe('AccountCardMenu viewport anchor', () => {
  const imported = { ...ACCOUNT, username: 'Imported', browserOnly: true, hasSavedPassword: true, userId: '' };
  it.each(['list', 'grid'] as const)('opens only the chosen profile in the %s without launching or inspecting it', view => {
    const onReLogin = vi.fn();
    const onClick = vi.fn();
    const onLaunch = vi.fn();
    const props = { view, account: imported, onReLogin, onClick, onLaunch, onRemove: vi.fn() };
    const { rerender } = render(<AccountCardMenu {...props} />);
    const signIn = { name: 'Sign in as @Imported in Chrome' };
    if (view === 'grid') {
      expect(screen.queryByText('UID')).toBeNull();
      expect(screen.getByText('Chrome')).toBeInTheDocument();
    }
    fireEvent.click(screen.getByRole('button', signIn));
    expect(onReLogin.mock.calls).toEqual([[imported]]);
    expect(onClick).not.toHaveBeenCalled();
    expect(onLaunch).not.toHaveBeenCalled();
    rerender(<AccountCardMenu {...props} onSelectToggle={vi.fn()} />);
    expect(screen.queryByRole('button', signIn)).toBeNull();
    rerender(<AccountCardMenu {...props} account={ACCOUNT} />);
    expect(screen.queryByRole('button', { name: /in Chrome$/ })).toBeNull();
  });

  it('sets up and opens the same profile from an imported username without a second account entry', async () => {
    vi.clearAllMocks();
    render(<AccountInspector account={imported} onClose={vi.fn()} actions={{
      onReLogin: account => { void openAccountPage(account, 'login'); },
    }} />);
    expect(screen.getByRole('button', { name: 'Copy username' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Set up automatic sign-in' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Load unpacked');
    fireEvent.click(screen.getByRole('button', { name: 'Sign in with Chrome' }));
    await waitFor(() => expect(vi.mocked(ipc.chromeOpenAccount).mock.calls).toEqual([
      ['roblox-501', 'setup'], ['roblox-501', 'login', 'Imported'],
    ]));
    expect(vi.mocked(ipc.moderationInfo).mock.calls).toEqual([['Imported'], ['Imported']]);
  });

  it('rejects malformed or mismatched profile names before opening a browser', async () => {
    vi.clearAllMocks();
    await expect(openAccountPage({ ...imported, username: 'Example:dummy' }, 'login'))
      .resolves.toBe('accounts.add.notFound');
    expect(ipc.moderationInfo).not.toHaveBeenCalled();
    await expect(openAccountPage({ ...imported, username: 'Other' }, 'login'))
      .resolves.toBe('accounts.add.notFound');
    expect(ipc.chromeOpenAccount).not.toHaveBeenCalled();
  });

  it('selects the right profile for the clicked account', () => {
    const onOpenBrowser = vi.fn();
    render(<AccountCardMenu account={ACCOUNT} onOpenBrowser={onOpenBrowser} onRemove={vi.fn()} />);
    fireEvent.contextMenu(screen.getByRole('heading', { name: ACCOUNT.username }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Open profile in Chrome' }));
    expect(onOpenBrowser).toHaveBeenCalledWith(ACCOUNT);
  });

  it('offers sign-in again on expired accounts even without a saved password', () => {
    const onReLogin = vi.fn();
    const expired = { ...ACCOUNT, cookieExpired: true };
    render(<AccountCardMenu account={expired} onReLogin={onReLogin} onRemove={vi.fn()} />);
    fireEvent.contextMenu(screen.getByRole('heading', { name: ACCOUNT.username }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Sign in again' }));
    expect(onReLogin).toHaveBeenCalledWith(expired);
  });

  it('keeps cookie-dependent actions out of browser profiles', () => {
    render(<AccountCardMenu account={{ ...ACCOUNT, browserOnly: true }} onRemove={vi.fn()} />);
    fireEvent.contextMenu(screen.getByRole('heading', { name: ACCOUNT.username }));
    expect(screen.queryByRole('menuitem', { name: 'Copy cookie' })).toBeNull();
    expect(screen.queryByRole('menuitem', { name: 'Quick login' })).toBeNull();
    expect(screen.getByRole('menuitem', { name: 'Sign in again' })).toBeInTheDocument();
  });

  it('uses the same browser actions from the inspector without claiming a verified session', () => {
    const onReLogin = vi.fn();
    const profile = { ...ACCOUNT, browserOnly: true };
    render(
      <AccountInspector
        account={profile}
        onClose={vi.fn()}
        actions={{ onReLogin, onQuickLogin: vi.fn(), onChangePassword: vi.fn() }}
      />,
    );
    expect(screen.getByText('In browser')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Quick login' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Sign in again' }));
    expect(onReLogin).toHaveBeenCalledWith(profile);
  });

  it('passes right-click client coordinates through without page/local offsets', () => {
    render(<AccountCardMenu account={ACCOUNT} onRemove={vi.fn()} />);

    const card = screen.getByRole('heading', { level: 3, name: 'pointer-user' }).closest('.acc-card');
    expect(card).not.toBeNull();
    fireEvent.contextMenu(card as HTMLElement, { clientX: 321, clientY: 187 });

    const menu = screen.getByRole('menu');
    expect(menu).toHaveStyle({ left: '321px', top: '187px' });
    expect(menu).toHaveAttribute('aria-label', 'Actions for pointer-user');
    expect(within(menu).getByText('@pointer-user')).toBeInTheDocument();
    expect(screen.getAllByRole('menuitem')).toHaveLength(12);
    expect(screen.getByRole('menuitem', { name: 'Sign in again' })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: 'Remove account' })).toHaveClass('is-danger');
    expect(screen.getByRole('menuitem', { name: 'Launch' })).toHaveClass('is-primary');
    expect(screen.getByRole('menuitem', { name: 'Copy cookie' })).toHaveClass(
      'command-menu__item--compact',
    );
  });

  it('keeps the exiting portal inert until its close animation completes', async () => {
    const onLaunch = vi.fn();
    render(<AccountCardMenu account={ACCOUNT} onLaunch={onLaunch} onRemove={vi.fn()} />);

    const card = screen.getByRole('heading', { level: 3, name: 'pointer-user' }).closest('.acc-card');
    fireEvent.contextMenu(card as HTMLElement, { clientX: 220, clientY: 160 });
    const menu = screen.getByRole('menu');
    fireEvent.click(screen.getByRole('menuitem', { name: 'Launch' }));

    expect(onLaunch).toHaveBeenCalledWith(ACCOUNT);
    expect(menu).toBeInTheDocument();
    expect(menu).toHaveAttribute('aria-hidden', 'true');
    expect(menu).toHaveAttribute('inert');
    expect(menu).toHaveStyle({ pointerEvents: 'none' });

    await waitFor(() => {
      expect(menu).not.toBeInTheDocument();
    });
  });
});

describe('Remove one local account', () => {
  const second = { ...ACCOUNT, id: 'two', userId: '1002', username: 'other-user' };

  beforeEach(() => {
    vi.clearAllMocks();
    useAccountStore.setState({ accounts: [ACCOUNT, second] });
  });

  function requestRemoval() {
    fireEvent.contextMenu(screen.getByRole('heading', { name: ACCOUNT.username }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Remove account' }));
    const dialog = screen.getByRole('dialog', { name: 'Remove account' });
    expect(dialog).toHaveTextContent('@pointer-user');
    expect(ipc.removeAccount).not.toHaveBeenCalled();
    return within(dialog);
  }

  it('removes only the right-clicked row, even when a different account is selected', async () => {
    render(<Accounts />);
    fireEvent.click(screen.getByRole('button', { name: 'Select' }));
    fireEvent.click(screen.getAllByRole('checkbox')[1]);
    fireEvent.click(requestRemoval().getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(useAccountStore.getState().accounts).toEqual([second]));
    expect(ipc.removeAccount).toHaveBeenCalledTimes(1);
    expect(ipc.removeAccount).toHaveBeenCalledWith(ACCOUNT.id);
    expect(screen.getByRole('toolbar', { name: 'Bulk actions' })).toHaveTextContent('1 account selected');
  });

  it('keeps the account when the dialog is cancelled', () => {
    render(<Accounts />);
    fireEvent.click(requestRemoval().getByRole('button', { name: 'Cancel' }));
    expect(ipc.removeAccount).not.toHaveBeenCalled();
    expect(useAccountStore.getState().accounts).toEqual([ACCOUNT, second]);
  });

  it('keeps both the account and selection when the local write fails', async () => {
    vi.mocked(ipc.removeAccount).mockRejectedValueOnce(new Error('Write failed'));
    render(<Accounts />);
    fireEvent.click(screen.getByRole('button', { name: 'Select' }));
    fireEvent.click(screen.getAllByRole('checkbox')[0]);
    fireEvent.click(requestRemoval().getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(ipc.removeAccount).toHaveBeenCalledTimes(1);
    expect(useAccountStore.getState().accounts).toEqual([ACCOUNT, second]);
    expect(screen.getAllByRole('checkbox')[0]).toHaveAttribute('aria-checked', 'true');
  });

  it('does not guess which record to delete for a duplicate legacy id', async () => {
    useAccountStore.setState({ accounts: [ACCOUNT, { ...second, id: ACCOUNT.id }] });
    render(<Accounts />);
    fireEvent.click(requestRemoval().getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(ipc.removeAccount).not.toHaveBeenCalled();
    expect(useAccountStore.getState().accounts).toHaveLength(2);
  });
});
