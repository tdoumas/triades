import {
  expect,
  expectNoUnexpectedRequests,
  installSupabaseMocks,
  makeProgress,
  PROFILE_A,
  PROFILE_B,
  progressRow,
  readLocalJson,
  seedSignedIn,
  test,
  type E2eProgress,
} from './fixtures';

/**
 * Profile switch while a sync is still in flight (the Phase A generation
 * guard, end to end): profile A's background sync is held open by a slow
 * progress GET that would visibly change the screen (unlocked 5 → 9,
 * theme classic → wizard). The user switches to profile B meanwhile.
 * When A's answer finally lands, B's screen/progress must be untouched,
 * while A's own snapshot still absorbs the synced progress (not lost).
 */
test('switching profile during a slow sync never applies the old profile progress', async ({
  page,
}) => {
  const snapshotA = makeProgress({ currentLevel: 5, unlockedLevel: 5 });
  const snapshotB = makeProgress({
    currentLevel: 2,
    unlockedLevel: 2,
    theme: 'forest',
  });

  // A's progress GET is held on a gate the test opens explicitly, so the
  // switch provably happens while the sync is in flight on any machine.
  let releaseSyncA!: () => void;
  const syncAGate = new Promise<void>((resolve) => {
    releaseSyncA = resolve;
  });

  const supabase = await installSupabaseMocks(page, {
    progress: (profile) => {
      if (profile.id === PROFILE_A.id) {
        return {
          waitFor: syncAGate,
          row: progressRow(
            profile,
            makeProgress({
              currentLevel: 9,
              unlockedLevel: 9,
              theme: 'wizard',
            }),
            7,
          ),
        };
      }
      return { row: progressRow(profile, snapshotB, 3) };
    },
  });
  await seedSignedIn(page, PROFILE_A, {
    snapshot: snapshotA,
    snapshots: { [PROFILE_B.id]: snapshotB },
  });

  await page.goto('/');
  await expect(page.locator('#profileBtn')).toContainText(PROFILE_A.displayName);
  // A's background sync is now parked inside the delayed progress GET.
  await expect
    .poll(() => supabase.progressGets.get(PROFILE_A.id) ?? 0)
    .toBeGreaterThan(0);

  // Switch profile through the real UI: profile dialog → Αλλαγή προφίλ →
  // profile list (remembered family code) → B → PIN → Σύνδεση.
  await page.locator('#profileBtn').click();
  await page.locator('#switchProfileBtn').click();
  await page
    .locator(`[data-profile-id="${PROFILE_B.id}"]`)
    .click({ timeout: 10_000 });
  await page.locator('#pinForm input[name="pin"]').fill('1234');
  await page.locator('#pinForm .cloud-submit').click();

  // B is signed in and B's progress applied — all before A's GET answered.
  await expect(page.locator('#profileBtn')).toContainText(PROFILE_B.displayName);
  await expect
    .poll(async () =>
      (await readLocalJson<E2eProgress>(page, 'tile-trio-progress-v1'))
        ?.unlockedLevel,
    )
    .toBe(2);
  expect(supabase.progressWrites.get(PROFILE_A.id) ?? 0).toBe(0);

  // Close the dialog, then let A's held sync land and write back.
  await page.locator('#cloudCloseBtn').click();
  releaseSyncA();
  await expect
    .poll(() => supabase.progressWrites.get(PROFILE_A.id) ?? 0, {
      timeout: 15_000,
    })
    .toBeGreaterThan(0);
  // Give the guarded completion a beat to (not) apply.
  await page.waitForTimeout(500);

  // The visible state is still B's: theme, level and profile chip.
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'forest');
  await expect(page.locator('#profileBtn')).toContainText(PROFILE_B.displayName);
  const active = await readLocalJson<E2eProgress>(page, 'tile-trio-progress-v1');
  expect(active?.unlockedLevel).toBe(2);
  expect(active?.theme).toBe('forest');

  // A's synced progress was preserved in A's snapshot, not dropped, and
  // the guest snapshot was not polluted either.
  const snapshots = await readLocalJson<Record<string, E2eProgress>>(
    page,
    'triades-progress-by-profile-v1',
  );
  expect(snapshots?.[PROFILE_A.id]?.unlockedLevel).toBe(9);
  expect(snapshots?.[PROFILE_B.id]?.unlockedLevel).toBe(2);
  const guest = await readLocalJson<E2eProgress>(
    page,
    'triades-guest-progress-v1',
  );
  expect(guest?.unlockedLevel).toBe(1);

  // And the game page agrees: unlocked up to 2, not 9.
  await page.locator('#homeTilesBtn').click();
  await expect(page.locator('.tiles-level-unlocked')).toContainText(
    'ξεκλείδωτο έως 2',
  );

  expectNoUnexpectedRequests(supabase);
});

/**
 * Manual sync during a run: «Συγχρονισμός τώρα» from inside a Τριάδες
 * game (settings → profile) with a slow progress GET that raises the
 * unlocked level (5 → 6) but keeps the current level. The run must not
 * restart: same level, the picked tile still in the tray.
 */
test('manual sync during a game does not restart the run', async ({ page }) => {
  const snapshot = makeProgress({ currentLevel: 3, unlockedLevel: 5 });

  const supabase = await installSupabaseMocks(page, {
    progress: (profile, getIndex) => {
      // First GET is the login/background sync: same progress, fast.
      // Second is the manual sync: slow, unlocked 5 → 6.
      if (getIndex === 1) return { row: progressRow(profile, snapshot, 4) };
      return {
        delayMs: 1_500,
        row: progressRow(
          profile,
          makeProgress({ currentLevel: 3, unlockedLevel: 6 }),
          5,
        ),
      };
    },
  });
  await seedSignedIn(page, PROFILE_A, { snapshot });

  await page.goto('/');
  await expect(page.locator('#profileBtn')).toContainText(PROFILE_A.displayName);
  // Background sync settled before we start playing.
  await expect
    .poll(() => supabase.progressWrites.get(PROFILE_A.id) ?? 0)
    .toBeGreaterThan(0);

  await page.locator('#homeTilesBtn').click();
  await page.locator('[data-game-home="play"]').click();
  await expect(page.locator('#tileGame')).toBeVisible();
  await expect(page.locator('#levelPill')).toContainText('Επίπεδο 3');

  // Make a move so a restart would be visible (tray would empty).
  await page.locator('#board .tile.free').first().click();
  await expect(page.locator('#tray .tray-slot.filled')).toHaveCount(1);
  const boardTiles = await page.locator('#board .tile').count();

  // Settings → Προφίλ → Συγχρονισμός τώρα, then back to the game while
  // the sync is still in flight.
  await page.locator('#settingsBtn').click();
  await page.locator('[data-open-profile]').click();
  await page.locator('#syncNowBtn').click();
  await expect
    .poll(() => supabase.progressGets.get(PROFILE_A.id) ?? 0)
    .toBeGreaterThan(1);
  await page.locator('#cloudCloseBtn').click();
  await expect(page.locator('#tileGame')).toBeVisible();

  // The manual sync lands (second write) and applies unlocked 6…
  await expect
    .poll(() => supabase.progressWrites.get(PROFILE_A.id) ?? 0, {
      timeout: 15_000,
    })
    .toBeGreaterThan(1);
  await expect
    .poll(async () =>
      (await readLocalJson<E2eProgress>(page, 'tile-trio-progress-v1'))
        ?.unlockedLevel,
    )
    .toBe(6);

  // …without restarting the run: same level, tray and board untouched.
  await expect(page.locator('#levelPill')).toContainText('Επίπεδο 3');
  await expect(page.locator('#tray .tray-slot.filled')).toHaveCount(1);
  await expect(page.locator('#board .tile')).toHaveCount(boardTiles);

  expectNoUnexpectedRequests(supabase);
});
