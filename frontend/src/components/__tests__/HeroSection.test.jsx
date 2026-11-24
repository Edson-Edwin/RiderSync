import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import HeroSection from '../HeroSection';
import { landingEntry } from '../../lib/landingEntry';

function renderHome(onJoin = vi.fn(), joinCode) {
  render(<MemoryRouter>
    <Routes>
      <Route path="/" element={<HeroSection onJoin={onJoin} joinCode={joinCode} />} />
      <Route path="/rides" element={<h1>Review your invite</h1>} />
    </Routes>
  </MemoryRouter>);
  return onJoin;
}

it('places the private invite and role actions before a public group-ride example', () => {
  renderHome();
  const open = screen.getByRole('form', { name: 'Open a ride invitation' });
  expect(within(open).getByRole('button', { name: 'Open invite' })).toBeVisible();
  expect(within(open).getByText('Sign in to review the plan before you join.')).toBeVisible();

  const links = within(screen.getByRole('navigation', { name: 'Start with RiderSync' }));
  for (const [label, href] of [
    ['Plan a ride', '/rides?draft=1'],
    ['Host an event', '/events/create'],
    ['List a rental bike', '/rental-owner/bikes/new'],
    ['Browse public events', '/events'],
  ]) expect(links.getByRole('link', { name: label })).toHaveAttribute('href', href);

  const example = screen.getByRole('region', { name: 'Saturday breakfast ride' });
  expect(open.compareDocumentPosition(example) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(within(example).getAllByRole('listitem')).toHaveLength(3);
  expect(within(example).queryByRole('link')).not.toBeInTheDocument();
  expect(within(example).getByText(/no live locations or participant data/)).toBeVisible();
  expect(screen.queryByText(/every journey, safer/i)).not.toBeInTheDocument();
});

it('keeps malformed codes on the homepage and hands off the exact mixed-case invite for review', () => {
  const onJoin = renderHome();
  const code = within(screen.getByRole('form', { name: 'Open a ride invitation' })).getByRole('textbox');
  const submit = screen.getByRole('button', { name: 'Open invite' });
  fireEvent.change(code, { target: { value: '../x' } });
  fireEvent.click(submit);
  expect(screen.getByRole('alert')).toHaveTextContent('5 to 15');
  expect(code).toHaveFocus();
  expect(code).toHaveAttribute('aria-invalid', 'true');
  expect(onJoin).not.toHaveBeenCalled();

  fireEvent.change(code, { target: { value: '  aB3dE7wQ  ' } });
  fireEvent.click(submit);
  expect(onJoin).toHaveBeenCalledOnce();
  expect(onJoin).toHaveBeenCalledWith('aB3dE7wQ');
  expect(screen.getByRole('heading', { name: 'Review your invite' })).toBeVisible();
});

it('limits registration continuations to specific local entry tasks', () => {
  expect(landingEntry('/rides?draft=1')).toBe('Plan a ride');
  expect(landingEntry('/rental-owner/bikes/new')).toBe('List a rental bike');
  expect(landingEntry('/events/create')).toBe('Host an event');
  expect(landingEntry('/rides', 'aB3dE7wQ')).toBe('Open a ride invite');
  expect(landingEntry('/rides')).toBeNull();
  for (const path of ['//elsewhere.test', '/events/create?next=//elsewhere.test', '/rent/list-bike/../foo', {}]) {
    expect(landingEntry(path)).toBeNull();
  }
});
