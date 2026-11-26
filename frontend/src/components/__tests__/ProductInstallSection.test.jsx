import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import ProductInstallSection from '../ProductInstallSection';

const play = 'https://play.google.com/store/apps/details?id=io.ridersync.mobile';
const beta = 'https://testflight.apple.com/join/A1b2C3d4';

function renderProducts(props = {}) {
  return render(<MemoryRouter><ProductInstallSection {...props} /></MemoryRouter>);
}

beforeEach(() => {
  vi.stubEnv('VITE_ANDROID_INSTALL_URL', '');
  vi.stubEnv('VITE_IOS_INSTALL_URL', '');
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

it('shows minimum devices and a web continuation when neither app is distributed', () => {
  renderProducts();
  const products = within(screen.getByRole('region', { name: 'Our Products' }));
  const android = within(products.getByRole('article', { name: 'RiderSync for Android' }));
  expect(android.getByText('Requires Android 7.0 or later.')).toBeVisible();
  expect(android.getByText(/currently unavailable/)).toBeVisible();
  const ios = within(products.getByRole('article', { name: 'RiderSync for iPhone' }));
  expect(ios.getByText('Requires iOS 15 or later.')).toBeVisible();
  expect(ios.getByText(/currently unavailable/)).toBeVisible();
  expect(products.getAllByRole('link')).toHaveLength(1);
  expect(products.getByRole('link', { name: 'Continue in browser' })).toHaveAttribute('href', '/rides');
});

it('opens each verified store destination separately and keeps the invitation on the page', () => {
  vi.stubEnv('VITE_ANDROID_INSTALL_URL', play);
  vi.stubEnv('VITE_IOS_INSTALL_URL', beta);
  renderProducts({ joinCode: 'MEMBER12', webHref: '/join/MEMBER12' });
  for (const [label, href] of [['Get it on Google Play', play], ['Join the TestFlight beta', beta]]) {
    const link = screen.getByRole('link', { name: label });
    expect(link).toHaveAttribute('href', href);
    expect(link).toHaveAttribute('target', '_blank');
    expect(link.relList.contains('noreferrer')).toBe(true);
  }
  expect(screen.getByText('Requires iOS 16 or later and TestFlight.')).toBeVisible();
  expect(screen.getByLabelText('Ride code')).toHaveValue('MEMBER12');
  expect(screen.getByRole('link', { name: 'Continue to ride in browser' })).toHaveAttribute('href', '/join/MEMBER12');
});

it('shows App Store availability independently of Android', () => {
  const url = 'https://apps.apple.com/in/app/ridersync/id1234567890';
  vi.stubEnv('VITE_IOS_INSTALL_URL', url);
  renderProducts();
  expect(screen.getByRole('link', { name: 'Download on the App Store' })).toHaveAttribute('href', url);
  expect(screen.getByText('Requires iOS 15 or later.')).toBeVisible();
  expect(screen.getByText(/Android app is currently unavailable/)).toBeVisible();
});

it.each([
  ['https://play.google.com/store/apps/details?id=com.other.app', 'not-a-url'],
  ['https://play.google.com/store/apps/details?id=io.ridersync.mobile.qa', ''],
  ['https://play.google.com/other?id=io.ridersync.mobile', 'https://testflight.apple.com/'],
  ['https://play.google.com.example.org/store/apps/details?id=io.ridersync.mobile', 'http://testflight.apple.com/join/A1b2C3d4'],
  ['https://user@play.google.com/store/apps/details?id=io.ridersync.mobile', 'https://apps.apple.com/in/app/ridersync'],
])('hides malformed or unrelated release destinations', (android, ios) => {
  vi.stubEnv('VITE_ANDROID_INSTALL_URL', android);
  vi.stubEnv('VITE_IOS_INSTALL_URL', ios);
  renderProducts();
  expect(screen.getAllByRole('link')).toHaveLength(1);
  expect(screen.getAllByText(/currently unavailable/)).toHaveLength(2);
});

it('selects the exact code for manual copying when clipboard access fails and allows retry', async () => {
  const write = vi.spyOn(navigator.clipboard, 'writeText')
    .mockRejectedValueOnce(new Error('Denied')).mockResolvedValueOnce(undefined);
  renderProducts({ joinCode: 'RIDE123' });
  const copy = screen.getByRole('button', { name: 'Copy ride code' });
  fireEvent.click(copy);
  expect(await screen.findByText(/Copy the selected code/)).toBeVisible();
  const input = screen.getByLabelText('Ride code');
  expect(input).toHaveFocus();
  expect(input.selectionEnd - input.selectionStart).toBe(input.value.length);
  fireEvent.click(copy);
  expect(await screen.findByText('Ride code copied.')).toBeVisible();
  expect(write).toHaveBeenCalledWith('RIDE123');
});
