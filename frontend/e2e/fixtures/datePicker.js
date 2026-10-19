import { expect } from '@playwright/test';

export async function chooseDate(page, label, value) {
  await page.getByRole('button', { name: label, exact: true }).click();
  const calendar = page.getByRole('dialog', { name: /calendar$/ });
  const [year, month] = value.split('-').map(Number);
  await calendar.getByRole('combobox', { name: 'Year', exact: true }).selectOption(String(year));
  await calendar.getByRole('combobox', { name: 'Month', exact: true }).selectOption(String(month - 1));
  await calendar.locator(`[data-present] [data-date="${value}"]`).click();
  await expect(calendar).toBeHidden();
}

export async function openRange(page, label) {
  await page.getByRole('button', { name: new RegExp(`^${label}:`) }).click();
  return page.getByRole('dialog', { name: label, exact: true });
}

export async function rangeDay(calendar, value) {
  const [year, month] = value.split('-').map(Number);
  // Calendar keyboard navigation exercises the same path used by keyboard users.
  let active = calendar.locator('[data-current] [data-date][tabindex="0"]');
  await active.focus();
  const current = (await active.getAttribute('data-date')).split('-').map(Number);
  let delta = (year - current[0]) * 12 + month - current[1];
  while (delta !== 0) {
    const step = Math.abs(delta) >= 12 ? 12 : 1;
    const previous = await active.getAttribute('data-date');
    await calendar.page().keyboard.press(`${step === 12 ? 'Shift+' : ''}${delta > 0 ? 'PageDown' : 'PageUp'}`);
    // Wait for React to commit the new focus target before sending the next key.
    await expect(active).not.toHaveAttribute('data-date', previous);
    await expect(active).toBeFocused();
    delta += delta > 0 ? -step : step;
  }
  const day = calendar.locator(`[data-current] [data-date="${value}"]`);
  await expect(day).toBeVisible();
  return day;
}

export async function chooseRange(page, label, start, end) {
  const calendar = await openRange(page, label);
  await (await rangeDay(calendar, start)).click();
  await (await rangeDay(calendar, end)).click();
  await calendar.getByRole('button', { name: 'Apply', exact: true }).click();
  await expect(calendar).toBeHidden();
}
