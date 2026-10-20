import React, { useState } from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import NewPasswordField from '../core/NewPasswordField';
import { passwordPolicyError } from '../../lib/passwordPolicy';

describe('password policy compatibility', () => {
  it('matches server length, whitespace and BCrypt byte boundaries without changing the password', () => {
    for (const password of ['', 'abcde', '      ', '\u2003'.repeat(6)]) expect(passwordPolicyError(password)).not.toBe('');
    for (const password of ['simple', 'a'.repeat(72), 'é'.repeat(36), '😀'.repeat(18), '😀😀😀', '\u00a0'.repeat(6)]) expect(passwordPolicyError(password)).toBe('');
    for (const password of ['a'.repeat(73), 'é'.repeat(37), '😀'.repeat(19)]) expect(passwordPolicyError(password)).toContain('72 UTF-8 bytes');
  });
});

function Form({ submit = () => {}, disabled = false }) {
  const [value, setValue] = useState('');
  return <form onSubmit={event => { event.preventDefault(); submit(value); }}>
    <NewPasswordField id="new-password" name="password" value={value} onValueChange={setValue} disabled={disabled} />
    <button>Save password</button>
  </form>;
}

it('scores locally, explains suggestions, and permits a server-valid password that misses suggestions', () => {
  const submit = vi.fn(); render(<Form submit={submit} />);
  const field = screen.getByLabelText('New Password', { exact: true });
  const meter = screen.getByRole('meter', { name: 'Password strength' });
  expect(field).toHaveAttribute('autocomplete', 'new-password');
  expect(meter).toHaveAttribute('aria-valuenow', '0');
  fireEvent.change(field, { target: { value: 'ab' } });
  expect(meter).toHaveAttribute('aria-valuetext', 'Too short');
  expect(field.checkValidity()).toBe(false);
  fireEvent.change(field, { target: { value: 'simple' } });
  expect(field.checkValidity()).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Save password' }));
  expect(submit).toHaveBeenCalledWith('simple');
  fireEvent.change(field, { target: { value: 'LongerPassword12!' } });
  expect(meter).toHaveAttribute('aria-valuenow', '4');
  expect(screen.getByRole('list', { name: 'Suggestions for a stronger password' })).toBeVisible();
});

it('blocks overlong UTF-8 input, never truncates it, and clears its error when corrected', () => {
  const submit = vi.fn(); render(<Form submit={submit} />);
  const field = screen.getByLabelText('New Password', { exact: true });
  fireEvent.change(field, { target: { value: 'é'.repeat(37) } });
  expect(field).toHaveValue('é'.repeat(37));
  expect(field).toHaveAttribute('aria-invalid', 'true');
  expect(field.checkValidity()).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: 'Save password' }));
  expect(submit).not.toHaveBeenCalled();
  fireEvent.change(field, { target: { value: 'é'.repeat(36) } });
  expect(field.checkValidity()).toBe(true);
  expect(field).not.toHaveAttribute('aria-invalid', 'true');
});

it('reveals without changing or submitting the value and respects disabled state', () => {
  const submit = vi.fn(); const view = render(<Form submit={submit} />);
  const field = screen.getByLabelText('New Password', { exact: true });
  fireEvent.change(field, { target: { value: 'LongerPassword12!' } });
  const reveal = screen.getByRole('button', { name: 'Show password' });
  expect(reveal).toHaveAttribute('aria-controls', field.id);
  fireEvent.click(reveal);
  expect(reveal).toHaveAttribute('aria-pressed', 'true');
  expect(field).toHaveAttribute('type', 'text');
  expect(field).toHaveValue('LongerPassword12!');
  expect(submit).not.toHaveBeenCalled();
  view.rerender(<Form disabled />);
  expect(field).toBeDisabled(); expect(reveal).toBeDisabled();
});
