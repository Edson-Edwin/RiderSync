import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, it, expect, vi } from 'vitest';
import ChatSummary from '../components/rides/ChatSummary';
import { readSummary } from '../lib/unread/readSummary';
import { ChatAPI } from '../chatApi';

vi.mock('../chatApi', () => ({ ChatAPI: { summary: vi.fn(), receipts: vi.fn(), messages: vi.fn() } }));
beforeEach(() => vi.resetAllMocks());

const snapshot_id = 'a'.repeat(64);
const recent = { version: 1, ride_id: 'r', scope: 'recent', message_count: 2, verification: 'PASS', snapshot_id,
  highlights: [{ category: 'correction', text: 'Correction: meet at Gate B at 7.', source_ids: ['update'] }],
  tasks: [{ task: 'bring the first-aid kit', owner: 'Anu', deadline: '2026-12-01', status: 'requested', source_ids: ['ask'] }],
  sources: [{ id: 'update', sender_name: 'Dev', text: 'Correction: meet at Gate B at 7.' },
    { id: 'ask', sender_name: 'Dev', text: 'Anu, please bring the first-aid kit by 2026-12-01.' }],
};

function open(scope = 'recent') {
  render(<ChatSummary rideId="r" scope={scope} />);
  fireEvent.click(screen.getByRole('button', { name: scope === 'recent' ? 'Summarize chat' : 'Summarize unread' }));
}

it('shows verified ride changes, actionable tasks and attributed source messages', async () => {
  ChatAPI.summary.mockResolvedValue(recent);
  open();
  expect(await screen.findByText('Revised plan')).toBeVisible();
  expect(screen.getByText('2 recent messages reviewed')).toBeVisible();
  expect(screen.getByText('Anu · requested · Due 2026-12-01')).toBeVisible();
  const task = screen.getByText('bring the first-aid kit').closest('li');
  fireEvent.click(within(task).getByText('View source message'));
  expect(within(task).getByText('Dev')).toBeVisible();
  expect(within(task).getByText('Anu, please bring the first-aid kit by 2026-12-01.')).toBeVisible();
  expect(ChatAPI.messages).not.toHaveBeenCalled();
  expect(ChatAPI.receipts).not.toHaveBeenCalled();
});

it('uses the local trained model for a legacy authorized unread snapshot', async () => {
  ChatAPI.summary.mockResolvedValueOnce({ version: 1, scope: 'unread_snapshot', ride_id: 'r', messages: [
    { id: 'first', sequence: '9007199254740992', sender: 'Dev', text: 'Meet at Pump A at 6.' },
    { id: 'edit', sequence: '9007199254740993', sender: 'Dev', text: 'Correction: Toolbox Café at 7.' },
    { id: 'ask', sequence: '9007199254740995', sender: 'Dev', timestamp: '2026-11-26T08:00:00Z', text: 'Anu, please bring the first-aid kit by 2026-12-01.' },
  ] });
  open('unread');
  expect(await screen.findByText('Revised plan')).toBeVisible();
  expect(screen.getByText('Anu · requested · Due 2026-12-01')).toBeVisible();
  expect(screen.getByText('Meet at Pump A at 6.')).not.toBeVisible();
  expect(ChatAPI.summary).toHaveBeenCalledWith('r', 'unread', expect.any(AbortSignal), undefined);
  expect(ChatAPI.receipts).not.toHaveBeenCalled();
});

it('accepts legacy AbortSignal implementations for an unread snapshot', async () => {
  ChatAPI.summary.mockResolvedValue({ version: 1, scope: 'unread_snapshot', ride_id: 'r', messages: [] });
  const summary = await readSummary('r', 'unread', { aborted: false });
  expect(summary.message_count).toBe(0);
  await expect(readSummary('r', 'unread', { aborted: true })).rejects.toMatchObject({ name: 'AbortError' });
});

it('rejects ordinary history returned by an older server', async () => {
  ChatAPI.summary.mockResolvedValue({ version: 2, ride_id: 'r', messages: [{ content: 'already read' }] });
  open('unread');
  expect(await screen.findByRole('alert')).toHaveTextContent('unavailable');
  expect(screen.queryByText('already read')).toBeNull();
  expect(ChatAPI.messages).not.toHaveBeenCalled();
});

it.each([
  ['FAIL', 3, 'The evidence check failed. Review the original chat messages.'],
  ['PASS', 0, 'No messages in this chat yet.'],
  ['NEEDS_REVIEW', 3, 'No clear updates or tasks found in these messages.'],
])('handles %s output for %i messages', async (verification, message_count, expected) => {
  ChatAPI.summary.mockResolvedValue({ ...recent, verification, message_count,
    highlights: verification === 'FAIL' ? recent.highlights : [], tasks: [] });
  open();
  expect(await screen.findByText(expected)).toBeVisible();
  expect(screen.queryByText('Revised plan')).toBeNull();
});

it('rechecks while visible and removes all previous private information on access loss', async () => {
  vi.useFakeTimers();
  try {
    ChatAPI.summary.mockResolvedValueOnce(recent).mockResolvedValueOnce({ version: 1, ride_id: 'r', scope: 'recent', snapshot_id, unchanged: true })
      .mockRejectedValueOnce(new Error('Ride membership ended.'));
    open();
    await act(async () => {});
    expect(screen.getByText('Revised plan')).toBeInTheDocument();
    await act(async () => { await vi.advanceTimersByTimeAsync(10000); });
    expect(ChatAPI.summary).toHaveBeenLastCalledWith('r', 'recent', expect.any(AbortSignal), snapshot_id);
    expect(screen.getByText('Revised plan')).toBeInTheDocument();
    await act(async () => { await vi.advanceTimersByTimeAsync(10000); });
    expect(screen.getByRole('alert')).toHaveTextContent('Ride membership ended.');
    expect(screen.queryByText('Revised plan')).toBeNull();
  } finally {
    vi.useRealTimers();
  }
});

it('discards an obsolete in-flight request when the account changes', async () => {
  let finish;
  ChatAPI.summary.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const page = render(<ChatSummary key="first:r" rideId="r" scope="recent" />);
  fireEvent.click(screen.getByRole('button', { name: 'Summarize chat' }));
  page.rerender(<ChatSummary key="second:r" rideId="r" scope="recent" />);
  await act(async () => { finish(recent); });
  expect(screen.queryByText('Revised plan')).toBeNull();
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('closes when the document is hidden and discards a late response', async () => {
  let finish;
  ChatAPI.summary.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  open('unread');
  const visibility = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
  try {
    act(() => document.dispatchEvent(new Event('visibilitychange')));
    const signal = ChatAPI.summary.mock.calls[0][2];
    expect(signal.aborted).toBe(true);
    await act(async () => { finish({ ...recent, scope: 'unread' }); });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByText('Revised plan')).toBeNull();
  } finally {
    visibility.mockRestore();
  }
});

it('requires exact snapshot identity before reusing prior private results', async () => {
  ChatAPI.summary.mockResolvedValue({ ...recent, unchanged: true, snapshot_id: 'b'.repeat(64) });
  await expect(readSummary('r', 'recent', new AbortController().signal, recent)).rejects.toThrow('has changed');
});
