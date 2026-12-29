import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { Account } from '@/types/models';
import { EditAccountModal } from './EditAccountModal';

const account: Account = {
  id: 'test', username: 'Example', userId: '123', nickname: '', cookie: '',
  hasSavedPassword: true, createdAt: '', lastUsed: null,
  donutProfileId: null, donutProfilePendingDelete: false,
};

function edit(record = account) {
  const onSave = vi.fn().mockResolvedValue(undefined);
  render(<EditAccountModal open account={record} onSave={onSave} onClose={vi.fn()} />);
  return { user: userEvent.setup(), onSave };
}

describe('Stored password protection', () => {
  it('never prefills a legacy password or sends it back when editing a note', async () => {
    const { user, onSave } = edit({ ...account, password: 'test-placeholder' });
    expect(screen.getByLabelText('Password')).toHaveValue('');
    await user.type(screen.getByLabelText('Notes'), 'updated');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(onSave).toHaveBeenCalledWith('test', { notes: 'updated' });
  });

  it('only clears a password after an explicit request', async () => {
    const { user, onSave } = edit();
    await user.click(screen.getByRole('checkbox', { name: /remove the password/i }));
    expect(screen.getByLabelText('Password')).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(onSave).toHaveBeenCalledWith('test', { password: '' });
  });

  it('allows replacing the password without revealing the previous one', async () => {
    const { user, onSave } = edit();
    await user.type(screen.getByLabelText('Password'), 'new-placeholder');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(onSave).toHaveBeenCalledWith('test', { password: 'new-placeholder' });
  });

  it('does not prompt for a password on a Chrome profile', () => {
    edit({ ...account, browserOnly: true, hasSavedPassword: false });
    expect(screen.queryByLabelText('Password')).toBeNull();
    expect(screen.queryByRole('checkbox')).toBeNull();
  });
});
