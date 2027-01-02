import {
  expect,
  expectNoUnexpectedRequests,
  installSupabaseMocks,
  seedGuest,
  test,
} from './fixtures';

/**
 * Guest smoke: the home hub lists all ten games, Τριάδες starts, and 🚪
 * walks back game → game page → home. No profile, so no cloud traffic is
 * expected at all — the mock still stands guard over supabase.co.
 */
test('guest: home shows 10 games, Τριάδες starts and exits back home', async ({
  page,
}) => {
  const supabase = await installSupabaseMocks(page);
  await seedGuest(page);

  await page.goto('/');
  await expect(page.locator('#homeScreen')).toBeVisible();
  await expect(page.locator('.home-card')).toHaveCount(10);
  await expect(page.locator('#profileBtn')).toContainText('Προφίλ');

  // Home → Τριάδες game page → play.
  await page.locator('#homeTilesBtn').click();
  await expect(page.locator('#gameHomeScreen')).toBeVisible();
  await page.locator('[data-game-home="play"]').click();
  await expect(page.locator('#tileGame')).toBeVisible();
  await expect(page.locator('#levelPill')).toContainText('Επίπεδο 1');
  await expect(page.locator('#board .tile')).not.toHaveCount(0);

  // A free tile can actually be picked into the tray.
  await page.locator('#board .tile.free').first().click();
  await expect(page.locator('#tray .tray-slot.filled')).toHaveCount(1);

  // 🚪 Έξοδος: game → game page → home.
  await page.locator('#exitBtn').click();
  await expect(page.locator('#gameHomeScreen')).toBeVisible();
  await expect(page.locator('#tileGame')).toBeHidden();
  await page.locator('#exitBtn').click();
  await expect(page.locator('#homeScreen')).toBeVisible();
  await expect(page.locator('.home-card')).toHaveCount(10);

  expect(supabase.requests).toEqual([]);
  expectNoUnexpectedRequests(supabase);
});

/**
 * Offline: after the first load the service worker serves the whole app,
 * so a reload with the network off still lands on home and a guest game
 * starts from cache.
 */
test('offline: home and a guest game load from the service worker cache', async ({
  page,
  context,
}) => {
  const supabase = await installSupabaseMocks(page);
  await seedGuest(page);

  await page.goto('/');
  await expect(page.locator('.home-card')).toHaveCount(10);

  // Wait until the SW is active and controlling, with the precache filled.
  await page.waitForFunction(async () => {
    if (!('serviceWorker' in navigator)) return false;
    const registration = await navigator.serviceWorker.ready;
    if (!registration.active || !navigator.serviceWorker.controller) {
      return false;
    }
    const cacheNames = await caches.keys();
    for (const name of cacheNames) {
      const cache = await caches.open(name);
      if (await cache.match('./index.html', { ignoreSearch: true })) {
        return true;
      }
      if (await cache.match('index.html', { ignoreSearch: true })) {
        return true;
      }
    }
    return false;
  });

  await context.setOffline(true);
  try {
    await page.reload();
    await expect(page.locator('#homeScreen')).toBeVisible();
    await expect(page.locator('.home-card')).toHaveCount(10);

    await page.locator('#homeTilesBtn').click();
    await page.locator('[data-game-home="play"]').click();
    await expect(page.locator('#tileGame')).toBeVisible();
    const art = page.locator('#board .tile.free img').first();
    await expect.poll(() => art.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBe(true);
    await page.locator('#board .tile.free').first().click();
    await expect(page.locator('#tray .tray-slot.filled')).toHaveCount(1);
    await page.locator('#settingsBtn').click();
    await page.locator('[data-theme-id="chinese"]').click();
    const chinese = page.locator('#board .tile.free img').first();
    await expect.poll(() => chinese.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0 && img.src.includes('chinese-'))).toBe(true);
  } finally {
    await context.setOffline(false);
  }

  expectNoUnexpectedRequests(supabase);
});
