import { render, screen, fireEvent } from '@testing-library/react';
import { beforeEach, it, expect, vi } from 'vitest';
import UnreadSummary from '../components/rides/UnreadSummary';
import { ChatAPI } from '../chatApi';
vi.mock('../chatApi', () => ({ ChatAPI: { messages: vi.fn(), receipts: vi.fn() } }));
beforeEach(() => vi.resetAllMocks());
it('renders verified local evidence without opening history or acknowledging messages', async () => {
  ChatAPI.messages.mockResolvedValueOnce({ version: 1, scope: 'unread_snapshot', ride_id: 'r', messages: [
    { id: 'first', sequence: '9007199254740992', sender: 'Dev', text: 'Meet at Pump A at 6.' },
    { id: 'edit', sequence: '9007199254740993', sender: 'Dev', text: 'Correction: Toolbox Café at 7.' },
    { id: 'ask', sequence: '9007199254740995', sender: 'Dev', timestamp: '2026-11-26T08:00:00Z', text: 'Anu, please bring the first-aid kit by 2026-12-01.' },
  ] }).mockRejectedValueOnce(new Error('Membership revoked'));
  render(<UnreadSummary rideId="r" />);
  fireEvent.click(screen.getByRole('button', { name: 'Summarize unread' }));
  expect(await screen.findByText(/Evidence check · PASS/)).toBeInTheDocument();
  expect(screen.getByText(/bring the first-aid kit · Anu · requested/)).toBeInTheDocument();
  expect(screen.getByText(/bring the first-aid kit · Anu · requested/)).toHaveTextContent('2026-12-01');
  expect(screen.queryByText(/Pump A/)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Close summary' }));
  fireEvent.click(screen.getByRole('button', { name: 'Summarize unread' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Membership revoked');
  expect(screen.queryByText(/first-aid/)).toBeNull();
  expect(ChatAPI.receipts).not.toHaveBeenCalled();
  expect(ChatAPI.messages).toHaveBeenCalledWith('r', expect.objectContaining({ unreadSnapshot: true }));
});
it('rejects ordinary history returned by an older server', async () => {
  ChatAPI.messages.mockResolvedValue({ version: 2, ride_id: 'r', messages: [{ content: 'already read' }] });
  render(<UnreadSummary rideId="r" />);
  fireEvent.click(screen.getByRole('button', { name: 'Summarize unread' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Unread snapshots are unavailable.');
  expect(screen.queryByText('already read')).toBeNull();
});
