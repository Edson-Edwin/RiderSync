const installedPages = new WeakSet();

export async function installBuiltAssets(page) {
  if (installedPages.has(page)) return;
  installedPages.add(page);
  // Preserve the actual production bytes, status, and headers while avoiding
  // desktop network-change interruptions in browser asset downloads.
  await page.route('**/assets/**', async route => {
    const response = await route.fetch();
    await route.fulfill({ response });
  });
}
