import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { PageActivityContext } from '@/components/PageRouter/pageActivity';
import { MAX_LOG_ENTRIES, useLogStore, type LogEntry } from '@/stores/logStore';
import { LogsPage } from './index';
import { EMPTY_LOG_MESSAGE } from './presentation';

const ENTRY: LogEntry = {
  ts: new Date('2026-07-12T18:05:09.125Z').getTime(),
  level: 'err',
  category: 'crash',
  message: 'Roblox client exited unexpectedly',
  meta: { account: 'alpha' },
};

async function selectLogFilter(user: ReturnType<typeof userEvent.setup>, name: string) {
  await user.click(screen.getByRole('combobox', { name: 'Filter log level' }));
  const option = screen.getByRole('option', { name });
  await user.click(option);
  // The menu remains mounted through its exit animation.
  await waitFor(() => expect(option).not.toBeInTheDocument());
}

describe('LogsPage operational console', () => {
  beforeEach(() => {
    useLogStore.setState({ entries: [], firstEntryId: 0 });
  });

  it('keeps the required empty message and gives the user a next action', () => {
    render(<LogsPage />);

    expect(screen.getByText(EMPTY_LOG_MESSAGE)).toBeInTheDocument();
    expect(screen.getByText(/launch an account or open a browser session/i)).toBeInTheDocument();
    expect(screen.getByLabelText('Session capture is active')).toBeInTheDocument();
  });

  it('filters operational rows and opens the searchable console toolbar', async () => {
    useLogStore.setState({ entries: [ENTRY] });
    const user = userEvent.setup();
    render(<LogsPage />);

    expect(screen.getByRole('log', { name: 'Session log' })).toHaveTextContent(
      'Roblox client exited unexpectedly',
    );

    await selectLogFilter(user, 'Information');
    expect(screen.getByText('No events match this view.')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Reset filter' }));
    await user.click(screen.getByRole('button', { name: 'Search' }));
    expect(screen.getByRole('textbox', { name: 'Find in log' })).toBeInTheDocument();
  });

  it('keeps capturing without refreshing a hidden table, then catches up on return', () => {
    const view = (active: boolean) => (
      <PageActivityContext.Provider value={active}><LogsPage /></PageActivityContext.Provider>
    );
    useLogStore.setState({ entries: [ENTRY] });
    const { rerender } = render(view(true));
    const log = screen.getByRole('log');
    rerender(view(false));
    act(() => useLogStore.getState().append({ ...ENTRY, message: 'While hidden' }));
    expect(useLogStore.getState().entries).toHaveLength(2);
    expect(log).not.toHaveTextContent('While hidden');
    rerender(view(true));
    expect(log).toHaveTextContent('While hidden');
  });

  it('navigates hits in reading order, pauses following and copies just the filtered lines', async () => {
    const entry = {
      ...ENTRY, ts: new Date(2026, 1, 1, 3, 4, 5, 6).getTime(),
      message: 'Crash or CRASH', meta: { account: 'alpha', unused: null },
    };
    useLogStore.setState({ entries: [entry, { ...ENTRY, category: 'system', level: 'info' }] });
    const user = userEvent.setup();
    render(<LogsPage />);
    await selectLogFilter(user, 'Errors');
    await user.click(screen.getByRole('button', { name: 'Search' }));
    const input = screen.getByRole('textbox');
    fireEvent.change(input, { target: { value: 'crash' } });
    const marks = screen.getByRole('log').querySelectorAll('mark');
    expect(marks).toHaveLength(3);
    expect(marks[0]).toHaveClass('log-hl-active');
    expect(screen.getByRole('button', { name: 'Paused' })).toBeDisabled();
    fireEvent.keyDown(input, { key: 'Enter', shiftKey: true });
    expect(marks[2]).toHaveClass('log-hl-active');
    expect(screen.getByText('3/3')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Next match' }));
    expect(marks[0]).toHaveClass('log-hl-active');
    await user.click(screen.getByRole('button', { name: 'Copy visible logs' }));
    expect(await navigator.clipboard.readText()).toBe('03:04:05.006  CRASH   Crash or CRASH  account=alpha');
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(screen.getByRole('button', { name: 'Following' })).toBeEnabled();
  });

  it('preserves rows, scrolling and the selected hit when the full buffer rolls over', async () => {
    const user = userEvent.setup();
    useLogStore.setState({ entries: [ENTRY] });
    render(<LogsPage />);
    await selectLogFilter(user, 'Errors');
    const other = { ...ENTRY, level: 'info', category: 'system' };
    const kept = { ...ENTRY, message: 'Kept' };
    const entries = [ENTRY, kept, ...Array<LogEntry>(MAX_LOG_ENTRIES - 2).fill(other)];
    act(() => useLogStore.setState({ entries }));
    const log = screen.getByRole('log');
    const body = log.closest('.rk-page__body') as HTMLDivElement;
    body.scrollTo = vi.fn();
    const keptRow = log.children[1];
    await user.click(screen.getByRole('button', { name: 'Search' }));
    const input = screen.getByRole('textbox');
    fireEvent.change(input, { target: { value: 'crash' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(keptRow.querySelector('.log-hl-active')).toBeTruthy();
    act(() => useLogStore.getState().append({ ...ENTRY, message: 'Another' }));
    expect(log.children[0]).toBe(keptRow);
    expect(keptRow.querySelector('.log-hl-active')).toBeTruthy();
    expect(screen.getByText('1/2')).toBeInTheDocument();
    expect(body.scrollTo).not.toHaveBeenCalled();
    fireEvent.keyDown(input, { key: 'Escape' });
    vi.mocked(body.scrollTo).mockClear();
    act(() => useLogStore.getState().append(ENTRY));
    expect(body.scrollTo).toHaveBeenCalledTimes(1);
    act(() => useLogStore.getState().append(other));
    expect(body.scrollTo).toHaveBeenCalledTimes(1);
  });
});
