import { useState } from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import DateRangeField from '../core/DateRangeField';

function Field(props) {
  const [range, setRange] = useState({ start: '', end: '' });
  return <form><DateRangeField label="Booking dates" startName="start" endName="end" {...range} onChange={setRange}
    min="2027-01-15" max="2027-02-20" {...props} /><output aria-label="Saved range">{range.start}/{range.end}</output></form>;
}
const day = (calendar, value) => calendar.querySelector(`[data-current] [data-date="${value}"]`);

describe('Arc date range form adapter', () => {
  it('applies both local endpoints atomically, orders reversed selections, and preserves FormData', async () => {
    const u = userEvent.setup(); render(<Field />);
    await u.click(screen.getByRole('button', { name: /^Booking dates:/ }));
    const calendar = screen.getByRole('dialog');
    expect(day(calendar, '2027-01-14')).toBeDisabled();
    await u.click(day(calendar, '2027-01-20')); await u.click(day(calendar, '2027-01-18'));
    expect(screen.getByLabelText('Saved range')).toHaveTextContent('/');
    expect(document.querySelector('input[name="start"]')).toHaveValue('');
    await u.click(within(calendar).getByRole('button', { name: 'Apply', exact: true }));
    expect(screen.getByLabelText('Saved range')).toHaveTextContent('2027-01-18/2027-01-20');
    const data = new FormData(document.querySelector('form'));
    expect(data.get('start')).toBe('2027-01-18'); expect(data.get('end')).toBe('2027-01-20');
    expect(screen.getByRole('button', { name: /^Booking dates:/ })).toHaveFocus();
  });
  it('discards drafts on Cancel and Escape', async () => {
    const u = userEvent.setup(); render(<Field />);
    const trigger = screen.getByRole('button', { name: /^Booking dates:/ });
    await u.click(trigger);
    await u.click(day(screen.getByRole('dialog'), '2027-01-18'));
    await u.click(screen.getByRole('button', { name: 'Cancel', exact: true }));
    expect(document.querySelector('input[name="start"]')).toHaveValue('');
    await u.click(trigger);
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(trigger).toHaveAttribute('aria-expanded', 'false'); expect(trigger).toHaveFocus();
  });
  it('requires a later return for daily rentals but permits same-day hourly rentals', async () => {
    const u = userEvent.setup(); const { rerender } = render(<Field minimumDaysBetween={1} />);
    await u.click(screen.getByRole('button', { name: /^Booking dates:/ }));
    let calendar = screen.getByRole('dialog');
    await u.click(day(calendar, '2027-01-18')); await u.click(day(calendar, '2027-01-18'));
    expect(within(calendar).getByRole('button', { name: 'Apply', exact: true })).toBeDisabled();
    rerender(<Field minimumDaysBetween={0} />);
    expect(within(calendar).getByRole('button', { name: 'Apply', exact: true })).toBeEnabled();
    await u.click(within(calendar).getByRole('button', { name: 'Apply', exact: true }));
    expect(screen.getByLabelText('Saved range')).toHaveTextContent('2027-01-18/2027-01-18');
  });
  it('retains native required validation and opens the range picker on invalid submission', async () => {
    render(<Field required />);
    const input = document.querySelector('input[name="start"]');
    expect(input.required).toBe(true); expect(input.readOnly).toBe(false);
    fireEvent.invalid(input);
    expect(screen.getByRole('alert')).toHaveTextContent('Please choose a valid start and end date.');
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });
});
