import { Profiler } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useAccountStore } from '@/stores/accountStore';
import { useInspectorStore } from '@/stores/inspectorStore';
import type { Account } from '@/types/models';
import { CommandPalette } from './index';

const account: Account = {
  id: 'one',
  userId: '38297',
  username: 'ocean_blue',
  nickname: 'Azure',
  cookie: '',
  createdAt: '',
  lastUsed: null,
  donutProfileId: null,
  donutProfilePendingDelete: false,
};

describe('CommandPalette', () => {
  afterEach(() => {
    act(() => {
      useAccountStore.setState({ accounts: [] });
      useInspectorStore.getState().close();
    });
  });

  it('ignores roster changes while closed and reads the latest account on open', () => {
    const onRender = vi.fn();
    const palette = (open: boolean) => (
      <Profiler id="palette" onRender={onRender}>
        <CommandPalette open={open} onClose={vi.fn()} />
      </Profiler>
    );
    const { rerender } = render(palette(false));
    onRender.mockClear();
    act(() => useAccountStore.setState({ accounts: [account] }));
    expect(onRender).not.toHaveBeenCalled();
    rerender(palette(true));
    expect(screen.getByRole('option', { selected: true })).toHaveTextContent('Launch Azure');
    expect(screen.getByText('Inspect Azure')).toBeInTheDocument();
  });

  it('keeps keyword matches, active selection and keyboard navigation in sync', () => {
    useAccountStore.setState({ accounts: [account] });
    const onClose = vi.fn();
    render(<CommandPalette open onClose={onClose} />);
    const input = screen.getByRole('textbox');
    fireEvent.change(input, { target: { value: 'OCEAN_BLUE' } });
    expect(screen.getAllByRole('option')).toHaveLength(2);
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    const active = screen.getByRole('option', { selected: true });
    expect(active).toHaveTextContent('Inspect Azure');
    expect(input).toHaveAttribute('aria-activedescendant', active.id);
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(useInspectorStore.getState().focusedAccountId).toBe(account.id);
  });

  it('closes once on Escape from inside or outside the dialog', () => {
    const onClose = vi.fn();
    render(<CommandPalette open onClose={onClose} />);
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});
