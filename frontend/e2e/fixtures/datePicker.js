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
