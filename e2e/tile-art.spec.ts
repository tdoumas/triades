import { expect, expectNoUnexpectedRequests, installSupabaseMocks, seedGuest, test } from './fixtures';

test('illustrated classic tiles switch to emoji without resetting a live game', async ({ page }) => {
  const mock = await installSupabaseMocks(page);
  await seedGuest(page);
  await page.goto('/');
  await page.locator('#homeTilesBtn').click();
  await page.locator('[data-game-home="play"]').click();
  const free = page.locator('#board .tile.free').first();
  const firstArt = free.locator('img.tile-art-image');
  await expect(firstArt).toBeVisible();
  await expect.poll(() => firstArt.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBe(true);
  await free.click();
  const before = await page.locator('#board .tile').count();
  const leftBefore = await page.locator('#leftVal').textContent();
  await expect(page.locator('#tray .tray-slot.filled img')).toHaveCount(1);

  await page.locator('#settingsBtn').click();
  await page.locator('[data-tile-art-mode="emoji"]').click();
  await expect(page.locator('[data-tile-art-mode="emoji"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#board .tile img')).toHaveCount(0);
  await expect(page.locator('#tray .tray-slot.filled')).toHaveCount(1);
  await expect(page.locator('#board .tile')).toHaveCount(before);
  await expect(page.locator('#leftVal')).toHaveText(leftBefore!);

  await page.locator('[data-tile-art-mode="illustrated"]').click();
  await expect(page.locator('#tray .tray-slot.filled img')).toHaveCount(1);
  await expect(page.locator('#board .tile img')).toHaveCount(before);

  for (const theme of ['wizard', 'forest', 'platform', 'food', 'christmas', 'chinese', 'classic']) {
    await page.locator(`[data-theme-id="${theme}"]`).click();
    await expect(page.locator('#board .tile img')).toHaveCount(before);
    await expect.poll(() => page.locator('#board .tile img').evaluateAll(images =>
      images.every(image => (image as HTMLImageElement).complete && (image as HTMLImageElement).naturalWidth > 0))).toBe(true);
    await expect(page.locator('#tray .tray-slot.filled img')).toHaveCount(1);
  }

  await page.locator('[data-tile-art-mode="emoji"]').click();
  await page.reload();
  await page.locator('#homeTilesBtn').click();
  await page.locator('[data-game-home="play"]').click();
  await expect(page.locator('#board .tile img')).toHaveCount(0);
  expectNoUnexpectedRequests(mock);
});

test('all ten game covers are illustrated on the menu and game homes', async ({ page }) => {
  const mock = await installSupabaseMocks(page);
  await seedGuest(page);
  await page.goto('/');
  const covers = page.locator('.home-card .art-picture');
  await expect(covers).toHaveCount(10);
  await expect.poll(() => covers.evaluateAll(images => images.every(image =>
    (image as HTMLImageElement).complete && (image as HTMLImageElement).naturalWidth > 0))).toBe(true);
  for (const id of ['Tiles', 'Spot', 'Draw', 'Arrows', 'Quiz', 'Lingo', 'Blocks', 'Solitaire', 'Necklace', 'Detective']) {
    await page.locator('#home' + id + 'Btn').click();
    const art = page.locator('.game-home-art .art-picture');
    await expect(art).toBeVisible();
    await expect.poll(() => art.evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth > 0)).toBe(true);
    await page.locator('[data-game-home="play"]').click();
    const gameId = id === 'Tiles' ? 'tile' : id.toLowerCase();
    await expect(page.locator('#' + gameId + 'Game')).toBeVisible();
    await page.goto('/');
  }
  expectNoUnexpectedRequests(mock);
});
