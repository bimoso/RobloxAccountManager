import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useToastStore } from '@/stores/toastStore';
import { ChromeSetupDialog } from '@/components/ChromeSetupDialog';

const mocks = vi.hoisted(() => ({
  validateCookie: vi.fn(),
  importCredentials: vi.fn(),
  moderationInfo: vi.fn(),
  chromeOpenAccount: vi.fn(),
}));

vi.mock('@/lib/ipc', () => ({ ipc: mocks }));

import { AddAccountModal } from './AddAccountModal';

beforeEach(() => {
  vi.clearAllMocks();
  useToastStore.getState().hideToast();
  mocks.moderationInfo.mockResolvedValue({ found: true, username: 'DemoUser', userId: '42' });
  mocks.chromeOpenAccount.mockResolvedValue(undefined);
  mocks.validateCookie.mockImplementation(async (cookie: string) => ({
    ok: true,
    username: `user-${cookie}`,
    userId: `id-${cookie}`,
  }));
});

describe('Chrome sign-in', () => {
  it('guides the selected profile through first use without forwarding a password', async () => {
    const user = userEvent.setup();
    const onAdd = vi.fn();
    mocks.importCredentials.mockResolvedValueOnce([{ username: 'DemoUser', id: 'local' }]);
    mocks.chromeOpenAccount.mockRejectedValueOnce('setup-required');
    render(<><AddAccountModal open onClose={vi.fn()} onAdd={onAdd} /><ChromeSetupDialog /></>);
    await user.click(screen.getByRole('button', { name: 'User:Pass' }));
    await user.paste('demouser:dummy');
    await user.click(screen.getByRole('button', { name: 'Import and open Roblox' }));
    const guide = await screen.findByRole('dialog', { name: 'Autofill in this profile' });
    expect(guide).toHaveTextContent('@DemoUser');
    expect(guide).not.toHaveTextContent('dummy');
    await user.click(screen.getByRole('button', { name: 'Chrome passwords' }));
    await user.click(screen.getByRole('button', { name: 'Prepare RAM Login' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Load unpacked');
    await user.click(screen.getByRole('button', { name: 'Loaded, open Roblox' }));
    expect(mocks.chromeOpenAccount.mock.calls).toEqual([
      ['roblox-42', 'login', 'DemoUser'], ['roblox-42', 'passwords'],
      ['roblox-42', 'setup'], ['roblox-42', 'login', 'DemoUser'],
    ]);
    expect(mocks.importCredentials).toHaveBeenCalledOnce();
    expect(mocks.moderationInfo).toHaveBeenCalledOnce();
    expect(onAdd).not.toHaveBeenCalled();
  });

  it('offers manual sign-in on an outdated extension and saves only after launching', async () => {
    const user = userEvent.setup();
    const onAdd = vi.fn().mockResolvedValue(undefined);
    mocks.chromeOpenAccount.mockRejectedValueOnce('assistant');
    render(<><AddAccountModal open onClose={vi.fn()} onAdd={onAdd} /><ChromeSetupDialog /></>);
    await user.type(screen.getByLabelText('Roblox username'), 'DemoUser');
    await user.click(screen.getByRole('button', { name: 'Sign in with Chrome' }));
    expect(onAdd).not.toHaveBeenCalled();
    await user.click(await screen.findByRole('button', { name: 'Open Roblox without assistant' }));
    expect(mocks.chromeOpenAccount.mock.calls).toEqual([['roblox-42', 'login', 'DemoUser'], ['roblox-42', 'login']]);
    expect(onAdd).toHaveBeenCalledOnce();
  });

  it('keeps setup failures visible and cancels without opening or creating the account', async () => {
    const user = userEvent.setup();
    const onAdd = vi.fn();
    const onClose = vi.fn();
    mocks.chromeOpenAccount.mockRejectedValueOnce('setup-required').mockRejectedValueOnce('missing');
    render(<><AddAccountModal open onClose={onClose} onAdd={onAdd} /><ChromeSetupDialog /></>);
    await user.type(screen.getByLabelText('Roblox username'), 'DemoUser');
    const login = screen.getByRole('button', { name: 'Sign in with Chrome' });
    await user.click(login);
    await user.click(await screen.findByRole('button', { name: 'Prepare RAM Login' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('missing');
    await user.keyboard('{Escape}');
    expect(login).toBeEnabled();
    expect(onClose).not.toHaveBeenCalled();
    expect(onAdd).not.toHaveBeenCalled();
    expect(mocks.chromeOpenAccount).toHaveBeenCalledTimes(2);
  });

  it('saves the profile on launch and supplies only the canonical public name to the assistant', async () => {
    const user = userEvent.setup();
    const onAdd = vi.fn().mockResolvedValue(undefined);
    const onClose = vi.fn();
    render(<AddAccountModal open onClose={onClose} onAdd={onAdd} />);
    await user.type(screen.getByLabelText('Roblox username'), '@demouser');
    await user.click(screen.getByRole('button', { name: 'Sign in with Chrome' }));
    expect(mocks.moderationInfo).toHaveBeenCalledWith('demouser');
    expect(mocks.chromeOpenAccount.mock.calls).toEqual([['roblox-42', 'login', 'DemoUser']]);
    expect(onAdd).toHaveBeenCalledOnce();
    expect(onAdd.mock.calls[0][0]).toMatchObject({
      username: 'DemoUser', userId: '42', browserOnly: true, cookie: '',
    });
    expect(onAdd.mock.calls[0][0]).not.toHaveProperty('password');
    expect(mocks.validateCookie).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('does not associate an unknown or mismatched username with a profile', async () => {
    const user = userEvent.setup();
    mocks.moderationInfo.mockResolvedValueOnce({ found: false });
    render(<AddAccountModal open onClose={vi.fn()} onAdd={vi.fn()} />);
    await user.type(screen.getByLabelText('Roblox username'), 'MissingUser');
    const login = screen.getByRole('button', { name: 'Sign in with Chrome' });
    await user.click(login);
    expect(await screen.findByRole('alert')).toHaveTextContent(/not found/i);
    await user.click(login);
    expect(mocks.chromeOpenAccount).not.toHaveBeenCalled();
  });

  it('does not save after a failed launch and allows retry', async () => {
    const user = userEvent.setup();
    const onAdd = vi.fn();
    mocks.chromeOpenAccount.mockRejectedValueOnce('missing');
    render(<AddAccountModal open onClose={vi.fn()} onAdd={onAdd} />);
    const input = screen.getByLabelText('Roblox username');
    await user.type(input, 'DemoUser');
    const login = screen.getByRole('button', { name: 'Sign in with Chrome' });
    await user.click(login);
    expect(await screen.findByRole('alert')).toHaveTextContent(/missing/i);
    expect(onAdd).not.toHaveBeenCalled();
    await user.click(login);
    expect(onAdd).toHaveBeenCalledOnce();
  });

  it('opens setup in the selected profile without saving an account', async () => {
    const user = userEvent.setup();
    const onAdd = vi.fn();
    render(<AddAccountModal open onClose={vi.fn()} onAdd={onAdd} />);
    await user.type(screen.getByLabelText('Roblox username'), 'DemoUser');
    await user.click(screen.getByRole('button', { name: 'Set up automatic sign-in' }));
    expect(mocks.chromeOpenAccount.mock.calls).toEqual([['roblox-42', 'setup']]);
    expect(await screen.findByRole('status')).toHaveTextContent('Load unpacked');
    expect(onAdd).not.toHaveBeenCalled();
  });

  it('opens a single profile after saving and keeps the password out of browser and lookup calls', async () => {
    const user = userEvent.setup();
    const onAdd = vi.fn();
    const onClose = vi.fn();
    mocks.importCredentials.mockResolvedValueOnce([{ username: 'demouser', id: 'local' }]);
    render(<AddAccountModal open onClose={onClose} onAdd={onAdd} />);
    await user.click(screen.getByLabelText('Roblox username'));
    await user.paste('demouser:test:only');
    expect(mocks.moderationInfo).not.toHaveBeenCalled();
    expect(screen.getByText(/Chrome profile for @demouser/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Import and open Roblox' }));
    expect(mocks.importCredentials.mock.calls).toEqual([[[{ username: 'demouser', password: 'test:only' }]]]);
    expect(mocks.moderationInfo.mock.calls).toEqual([['demouser']]);
    expect(mocks.chromeOpenAccount.mock.calls).toEqual([['roblox-42', 'login', 'DemoUser']]);
    expect(mocks.validateCookie).not.toHaveBeenCalled();
    expect(onAdd).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledOnce();
    expect(screen.getByLabelText('Accounts in User:Pass format')).toHaveValue('');
    expect(useToastStore.getState().toast?.text).not.toContain('test:only');
  });

  it('does not launch on a failed vault write and reports a separate launch failure after retry', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    mocks.importCredentials.mockRejectedValueOnce('locked').mockResolvedValueOnce([{ id: 'local' }]);
    mocks.chromeOpenAccount.mockRejectedValueOnce('missing');
    render(<AddAccountModal open onClose={onClose} onAdd={vi.fn()} />);
    await user.click(screen.getByRole('button', { name: 'User:Pass' }));
    await user.paste('DemoUser:dummy');
    const open = screen.getByRole('button', { name: 'Import and open Roblox' });
    await user.click(open);
    expect(screen.getByRole('alert')).toHaveTextContent(/not saved/i);
    expect(mocks.moderationInfo).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    await user.click(open);
    await waitFor(() => expect(useToastStore.getState().toast?.kind).toBe('error'));
    expect(useToastStore.getState().toast?.text).toMatch(/Added 1.*Chrome is missing/);
    expect(mocks.importCredentials).toHaveBeenCalledTimes(2);
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('keeps plain import local even for a single account', async () => {
    const user = userEvent.setup();
    mocks.importCredentials.mockResolvedValueOnce([]);
    render(<AddAccountModal open onClose={vi.fn()} onAdd={vi.fn()} />);
    await user.click(screen.getByRole('button', { name: 'User:Pass' }));
    await user.paste('DemoUser:dummy');
    await user.click(screen.getByRole('button', { name: 'Import (1)' }));
    expect(mocks.importCredentials).toHaveBeenCalledOnce();
    expect(mocks.moderationInfo).not.toHaveBeenCalled();
    expect(mocks.chromeOpenAccount).not.toHaveBeenCalled();
  });

  it('routes pasted pairs to the local vault and never sends them to Roblox', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    mocks.importCredentials.mockResolvedValueOnce([]);
    render(<AddAccountModal open onClose={onClose} onAdd={vi.fn()} />);
    const input = screen.getByLabelText('Roblox username');
    await user.click(input);
    await user.paste('test:dummy, next:pass:word');
    expect(screen.getByLabelText('Accounts in User:Pass format')).toHaveValue('test:dummy, next:pass:word');
    expect(screen.queryByRole('button', { name: 'Import and open Roblox' })).toBeNull();
    expect(mocks.importCredentials).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Cookies' }));
    const cookies = screen.getByLabelText('Cookie(s) de Roblox');
    await user.click(cookies);
    await user.paste('abc\ntest:dummy');
    expect(screen.getByRole('alert')).toHaveTextContent('entry 1');
    expect(screen.getByRole('button', { name: 'Import (0)' })).toBeDisabled();
    const field = screen.getByLabelText('Accounts in User:Pass format');
    await user.clear(field);
    await user.paste('One:first, Two:second\nThree:third');
    await user.click(screen.getByRole('button', { name: 'Import (3)' }));
    expect(mocks.importCredentials.mock.calls).toEqual([[[{ username: 'One', password: 'first' },
      { username: 'Two', password: 'second' }, { username: 'Three', password: 'third' }]]]);
    expect(onClose).toHaveBeenCalledOnce();
    expect(mocks.moderationInfo).not.toHaveBeenCalled();
    expect(mocks.validateCookie).not.toHaveBeenCalled();
    expect(mocks.chromeOpenAccount).not.toHaveBeenCalled();
  });
});

describe('AddAccountModal unified cookie flow', () => {
  it('uses one Cookie(s) method for a single cookie and closes on success', async () => {
    const user = userEvent.setup();
    const onAdd = vi.fn().mockResolvedValue(undefined);
    const onClose = vi.fn();
    render(<AddAccountModal open onClose={onClose} onAdd={onAdd} />);

    await user.click(screen.getByRole('button', { name: 'Cookies' }));
    await user.type(screen.getByLabelText('Cookie(s) de Roblox'), 'cookie-one');
    await user.click(screen.getByRole('button', { name: 'Añadir cuenta' }));

    await waitFor(() => expect(onAdd).toHaveBeenCalledTimes(1));
    expect(mocks.validateCookie).toHaveBeenCalledWith('cookie-one');
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('processes every non-empty line through the same control', async () => {
    const user = userEvent.setup();
    const onAdd = vi.fn().mockResolvedValue(undefined);
    render(<AddAccountModal open onClose={vi.fn()} onAdd={onAdd} />);

    await user.click(screen.getByRole('button', { name: 'Cookies' }));
    await user.type(screen.getByLabelText('Cookie(s) de Roblox'), 'cookie-a\n\ncookie-b');
    expect(screen.getByText(/cookies detectadas/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Añadir cuentas' }));

    await waitFor(() => expect(onAdd).toHaveBeenCalledTimes(2));
    expect(mocks.validateCookie.mock.calls.map(([cookie]) => cookie)).toEqual([
      'cookie-a',
      'cookie-b',
    ]);
    expect(screen.getByText('Se añadieron 2 de 2 cuentas.')).toBeInTheDocument();
  });
});
