import { useState } from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import DateField from '../core/DateField';

function Field({ initial = '', ...props }) {
  const [value, setValue] = useState(initial);
  return <form><DateField label="Delivery date" name="delivery" value={value} onChange={setValue} {...props} /><output aria-label="Saved day">{value}</output></form>;
}

describe('Arc date field form adapter', () => {
  it('enforces date bounds and writes the selected local day to the form', async () => {
    const u = userEvent.setup();
    render(<Field min="2027-01-15" max="2027-01-20" />);
    await u.click(screen.getByLabelText('Delivery date'));
    const calendar = screen.getByRole('dialog', { name: 'Delivery date calendar' });
    expect(within(calendar).getByRole('gridcell', { name: /January 14, 2027/ })).toBeDisabled();
    expect(within(calendar).getByRole('gridcell', { name: /January 21, 2027/ })).toBeDisabled();
    await u.click(within(calendar).getByRole('gridcell', { name: /January 18, 2027/ }));
    expect(screen.getByLabelText('Saved day')).toHaveTextContent('2027-01-18');
    expect(new FormData(document.querySelector('form')).get('delivery')).toBe('2027-01-18');
  });
  it('clears an optional date and returns focus to its trigger', async () => {
    const u = userEvent.setup(); render(<Field initial="1999-04-05" />);
    const trigger = screen.getByLabelText('Delivery date');
    await u.click(trigger); await u.click(screen.getByRole('button', { name: 'Clear', exact: true }));
    expect(screen.getByLabelText('Saved day')).toBeEmptyDOMElement();
    expect(trigger).toHaveFocus(); expect(trigger).toHaveAttribute('aria-expanded', 'false');
  });
  it('preserves native required validation and guides the user into the calendar', async () => {
    render(<Field required />);
    const input = document.querySelector('input[name="delivery"]');
    expect(input.required).toBe(true);
    fireEvent.invalid(input);
    expect(await screen.findByText('Please choose a date.')).toBeVisible();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });
  it('keeps disabled fields inert and dismisses on Escape', async () => {
    const u = userEvent.setup(); const { rerender } = render(<Field disabled />);
    expect(screen.getByLabelText('Delivery date')).toBeDisabled();
    rerender(<Field />); await u.click(screen.getByLabelText('Delivery date'));
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    await waitFor(() => expect(screen.getByLabelText('Delivery date')).toHaveAttribute('aria-expanded', 'false'));
    expect(screen.getByLabelText('Delivery date')).toHaveFocus();
  });
});
