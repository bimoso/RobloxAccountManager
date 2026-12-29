import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { openAccountPage, openChrome } from '@/lib/chrome';
import { ChromePanel } from './ChromePanel';

const launch = vi.hoisted(() => vi.fn());
const accountLaunch = vi.hoisted(() => vi.fn());
const publicLookup = vi.hoisted(() => vi.fn());
vi.mock('@/lib/ipc', () => ({ ipc: { chromeOpen: launch, chromeOpenAccount: accountLaunch, moderationInfo: publicLookup } }));

beforeEach(() => {
  launch.mockReset().mockResolvedValue(undefined);
  accountLaunch.mockReset().mockResolvedValue(undefined);
  publicLookup.mockReset();
});

describe('Chrome browser', () => {
  it('opens an individually selected local import in the same profile as browser setup', async () => {
    const account = { id: 'local-1', userId: '', username: 'demo', browserOnly: true, password: 'dummy' };
    publicLookup.mockResolvedValue({ found: true, userId: '42', username: 'Demo' });
    await openAccountPage(account, 'login');
    expect(publicLookup.mock.calls).toEqual([['demo']]);
    expect(accountLaunch.mock.calls).toEqual([['roblox-42', 'login', 'Demo']]);
  });

  it('opens directly without a profile selector, token or account details', async () => {
    const user = userEvent.setup();
    const { container } = render(<ChromePanel />);
    expect(container.querySelector('input, select')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Open Chrome' }));
    expect(launch.mock.calls).toEqual([[]]);
  });

  it('explains a modified browser and allows a retry', async () => {
    const user = userEvent.setup();
    launch.mockRejectedValueOnce('changed');
    render(<ChromePanel />);
    const button = screen.getByRole('button', { name: 'Open Chrome' });
    await user.click(button);
    expect(await screen.findByRole('alert')).toHaveTextContent('Google signature');
    await user.click(button);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('coalesces concurrent clicks and resets after a failed start', async () => {
    launch.mockRejectedValueOnce('missing');
    const first = openChrome();
    expect(openChrome()).toBe(first);
    expect(launch).toHaveBeenCalledOnce();
    await expect(first).resolves.toBe('chrome.error.missing');
    await expect(openChrome()).resolves.toBeNull();
    expect(launch).toHaveBeenCalledTimes(2);
  });

  it('coalesces only identical destinations and never passes credentials to the browser', async () => {
    const account = { id: 'one', userId: '42', cookie: 'dummy', password: 'dummy' };
    const first = openAccountPage(account, 'login');
    expect(openAccountPage({ id: 'merged', userId: '42' }, 'login')).toBe(first);
    const game = openAccountPage(account, '123');
    const other = openAccountPage({ id: 'two', userId: '73' }, 'login');
    await Promise.all([first, game, other]);
    expect(accountLaunch.mock.calls).toEqual([
      ['roblox-42', 'login'], ['roblox-42', '123'], ['roblox-73', 'login'],
    ]);
    expect(launch).not.toHaveBeenCalled();
  });
});
