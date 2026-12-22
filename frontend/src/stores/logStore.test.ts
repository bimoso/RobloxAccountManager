import { afterEach, describe, expect, it, vi } from 'vitest';
import { ipc } from '@/lib/ipc';
import { appendLogEntry, MAX_LOG_ENTRIES, toLogEntry, useLogStore } from './logStore';

describe('session log buffer', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    useLogStore.setState({ entries: [], firstEntryId: 0 });
  });

  it('retains the latest entries without mutating the previous snapshot', () => {
    const old = [1, 2, 3].map((ts) => toLogEntry({ ts }));
    const added = toLogEntry({ ts: 4 });
    expect(appendLogEntry(old, added, 2)).toEqual([old[2], added]);
    expect(appendLogEntry(old, added, 1)).toEqual([added]);
    expect(appendLogEntry(old, added, 0)).toEqual([]);
    expect(old.map((entry) => entry.ts)).toEqual([1, 2, 3]);
  });

  it('numbers IPC and local entries in the same sequence despite timestamp collisions', async () => {
    const stop = vi.fn();
    const listen = vi.spyOn(ipc, 'onLogEntry').mockResolvedValue(stop);
    const unlisten = await useLogStore.getState().subscribe();
    const receive = listen.mock.calls[0][0];
    const entry = toLogEntry({ ts: 5, message: 'Earlier' });
    useLogStore.setState({ entries: Array(MAX_LOG_ENTRIES - 1).fill(entry) });
    receive({ ts: 5, message: 'Remote', meta: null });
    expect(useLogStore.getState().firstEntryId).toBe(0);
    useLogStore.getState().append(entry);
    receive({ ts: 5, message: 'Latest' });
    const state = useLogStore.getState();
    expect(state.firstEntryId).toBe(2);
    expect(state.entries).toHaveLength(MAX_LOG_ENTRIES);
    expect(state.entries.slice(-3).map((row) => row.message)).toEqual(['Remote', 'Earlier', 'Latest']);
    expect(state.entries[MAX_LOG_ENTRIES - 3].meta).toEqual({});
    unlisten();
    expect(stop).toHaveBeenCalledOnce();
  });
});
