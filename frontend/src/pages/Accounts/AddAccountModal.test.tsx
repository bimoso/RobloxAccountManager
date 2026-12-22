import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  validateCookie: vi.fn(),
  onChromeProgress: vi.fn(),
  onWayfernProgress: vi.fn(),
  cancelLogin: vi.fn(),
  openLogin: vi.fn(),
  loginCredentials: vi.fn(),
}));

vi.mock('@/lib/ipc', () => ({ ipc: mocks }));

import { AddAccountModal } from './AddAccountModal';

beforeEach(() => {
  vi.clearAllMocks();
  mocks.onChromeProgress.mockResolvedValue(() => undefined);
  mocks.onWayfernProgress.mockResolvedValue(() => undefined);
  mocks.cancelLogin.mockResolvedValue(undefined);
  mocks.validateCookie.mockImplementation(async (cookie: string) => ({
    ok: true,
    username: `user-${cookie}`,
    userId: `id-${cookie}`,
  }));
});

describe('AddAccountModal manual browser dialog', () => {
  function start() {
    fireEvent.click(screen.getByRole('button', { name: 'Iniciar sesión con Roblox' }));
  }

  it('only shows actual download progress and lets the user retry after closing the browser', async () => {
    let finish!: (result: unknown) => void;
    mocks.openLogin.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
    render(<AddAccountModal open onClose={vi.fn()} onAdd={vi.fn()} />);
    const progress = mocks.onWayfernProgress.mock.calls[0][0];
    act(() => progress({ stage: 'downloading', percent: 40 }));
    expect(screen.queryByRole('status')).toBeNull();
    start();
    expect(screen.getByRole('status')).toHaveTextContent('Preparando el navegador');
    expect(screen.queryByText(/0%/)).toBeNull();
    expect(screen.getByRole('tab', { name: 'Cookie(s)' })).toBeDisabled();
    fireEvent.keyDown(screen.getByRole('tab', { name: 'Iniciar sesión' }), { key: 'ArrowRight' });
    expect(screen.getByRole('tab', { name: 'Iniciar sesión' })).toHaveAttribute('aria-selected', 'true');
    act(() => progress({ stage: 'downloading', percent: 51.7 }));
    expect(screen.getByRole('status')).toHaveTextContent('52%');
    act(() => progress({ stage: 'extracting' }));
    expect(screen.getByRole('status')).toHaveTextContent('Instalando');
    act(() => progress({ stage: 'ready' }));
    expect(screen.getByRole('status')).toHaveTextContent('ventana de Roblox');
    await act(async () => finish({ success: false, error: 'Login window closed' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Se cerró la ventana');
    expect(screen.getByRole('button', { name: 'Volver a intentar' })).toBeEnabled();
    expect(mocks.cancelLogin).not.toHaveBeenCalled();
  });

  it.each(['Escape', 'backdrop', 'button', 'unmount'])('cancels once on %s and ignores late results', async (mode) => {
    let finish!: (result: unknown) => void;
    mocks.openLogin.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
    const onClose = vi.fn();
    const onAdd = vi.fn();
    const view = render(<AddAccountModal open onClose={onClose} onAdd={onAdd} />);
    start();
    if (mode === 'Escape') fireEvent.keyDown(document, { key: 'Escape' });
    if (mode === 'backdrop') fireEvent.click(screen.getByRole('dialog').parentElement!);
    if (mode === 'button') fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
    view.unmount();
    expect(mocks.cancelLogin).toHaveBeenCalledTimes(1);
    await act(async () => finish({ success: true, username: 'test', cookie: 'dummy' }));
    expect(onAdd).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(mode === 'unmount' ? 0 : 1);
  });

  it('does not allow a closed dialog to reset the next one', async () => {
    let finish!: (result: unknown) => void;
    mocks.openLogin.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
    mocks.openLogin.mockReturnValueOnce(new Promise(() => {}));
    const onAdd = vi.fn();
    const onClose = vi.fn();
    const modal = (open: boolean) => <AddAccountModal open={open} onAdd={onAdd} onClose={onClose} />;
    const view = render(modal(true));
    start();
    view.rerender(modal(false));
    expect(mocks.cancelLogin).toHaveBeenCalledTimes(1);
    view.rerender(modal(true));
    start();
    await act(async () => finish({ success: true, username: 'test', cookie: 'dummy' }));
    expect(onAdd).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole('status')).toHaveTextContent('Preparando');
  });

  it('unblocks after inactivity and protects a new attempt from the old response', async () => {
    vi.useFakeTimers();
    try {
      let finish!: (result: unknown) => void;
      mocks.openLogin.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
      mocks.openLogin.mockReturnValueOnce(new Promise(() => {}));
      const onClose = vi.fn();
      render(<AddAccountModal open onClose={onClose} onAdd={vi.fn()} />);
      start();
      act(() => vi.advanceTimersByTime(60_000));
      act(() => mocks.onWayfernProgress.mock.calls[0][0]({ stage: 'ready' }));
      act(() => vi.advanceTimersByTime(5 * 60_000));
      expect(mocks.cancelLogin).not.toHaveBeenCalled();
      act(() => vi.advanceTimersByTime(60_000));
      expect(mocks.cancelLogin).toHaveBeenCalledTimes(1);
      expect(screen.getByRole('alert')).toHaveTextContent('no respondió');
      fireEvent.click(screen.getByRole('button', { name: 'Volver a intentar' }));
      await act(async () => finish({ success: false, error: 'old error' }));
      expect(screen.getByRole('status')).toHaveTextContent('Preparando');
      expect(screen.queryByRole('alert')).toBeNull();
      expect(onClose).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('AddAccountModal unified cookie flow', () => {
  it('uses one Cookie(s) method for a single cookie and closes on success', async () => {
    const user = userEvent.setup();
    const onAdd = vi.fn().mockResolvedValue(undefined);
    const onClose = vi.fn();
    render(<AddAccountModal open onClose={onClose} onAdd={onAdd} />);

    expect(screen.queryByRole('tab', { name: 'Una cookie' })).not.toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: 'Varias cookies' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: 'Cookie(s)' }));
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

    await user.click(screen.getByRole('tab', { name: 'Cookie(s)' }));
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

describe('AddAccountModal user:pass flow', () => {
  it('opens credential login even when the username is already saved', async () => {
    const user = userEvent.setup();
    const existing = buildExistingAccount('Alice');
    const onUpdate = vi.fn().mockResolvedValue(undefined);
    mocks.loginCredentials.mockResolvedValue({
      success: true,
      cookie: 'fresh-cookie',
      username: 'Alice',
      userId: existing.userId,
    });

    render(
      <AddAccountModal
        open
        onClose={vi.fn()}
        onAdd={vi.fn().mockResolvedValue(undefined)}
        accounts={[existing]}
        onUpdate={onUpdate}
      />,
    );

    await user.click(screen.getByRole('tab', { name: 'User : Pass' }));
    await user.type(
      screen.getByLabelText(/Credenciales \(user:pass/i),
      'alice@example.com:secret',
    );
    await user.click(screen.getByRole('button', { name: 'Procesar credenciales' }));

    await waitFor(() =>
      expect(mocks.loginCredentials).toHaveBeenCalledWith('alice@example.com', 'secret'),
    );
    expect(onUpdate).toHaveBeenCalledWith(
      existing.id,
      expect.objectContaining({ cookie: 'fresh-cookie', password: 'secret' }),
    );
  });
});

function buildExistingAccount(username: string) {
  return {
    id: `saved-${username}`,
    username,
    userId: '42',
    nickname: '',
    cookie: 'old-cookie',
    createdAt: '',
    lastUsed: null,
    donutProfileId: null,
    donutProfilePendingDelete: false,
  };
}
