import { test as base } from '@playwright/test';
import { installBuiltAssets } from './assets';

export { expect, request } from '@playwright/test';

export const test = base.extend({
  page: async ({ page }, use) => {
    await installBuiltAssets(page);
    try {
      await use(page);
    } finally {
      // Detach handlers before Playwright disposes the request context. Ignore
      // only callbacks left in flight after the test; active checks still fail.
      if (!page.isClosed()) await page.unrouteAll({ behavior: 'ignoreErrors' });
    }
  },
});
