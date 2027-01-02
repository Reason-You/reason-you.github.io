async page => {
  const baseUrl = page.url().match(/^https?:\/\/[^/]+/)?.[0] || 'http://localhost:3000';
  const report = { checks: [], failures: [], errors: [] };
  const assert = (value, message) => { if (!value) report.failures.push(message); };
  const disjoint = (a, b) => a && b && (a.x + a.width <= b.x + 0.5 || b.x + b.width <= a.x + 0.5 || a.y + a.height <= b.y + 0.5 || b.y + b.height <= a.y + 0.5);

  const open = async (options = {}) => {
    const c = await page.context().browser().newContext({
      viewport: { width: options.width ?? (options.mobile ? 390 : 1280), height: options.height ?? (options.mobile ? 844 : 900) },
      hasTouch: !!options.mobile,
      isMobile: !!options.mobile,
      reducedMotion: options.reduced ? 'reduce' : 'no-preference',
      deviceScaleFactor: 1,
      timezoneId: 'Asia/Shanghai',
    });
    const theme = options.theme ?? 'dark';
    await c.addInitScript(({ hidden, theme, storage }) => {
      localStorage.setItem('theme-storage', JSON.stringify({ state: { theme }, version: 0 }));
      if (storage && !sessionStorage.getItem('__qaSeeded')) {
        for (const [k, v] of Object.entries(storage)) localStorage.setItem(k, v);
        sessionStorage.setItem('__qaSeeded', '1');
      }
      if (hidden) {
        window.__qaHidden = true;
        Object.defineProperty(document, 'hidden', { configurable: true, get: () => window.__qaHidden });
      }
    }, { hidden: !!options.hidden, theme, storage: options.storage ?? null });
    const p = await c.newPage();
    p.on('pageerror', e => report.errors.push(e.message));
    const utc = options.utc ?? '2026-01-15T13:00:00Z';
    if (!options.liveClock) await p.clock.install({ time: new Date(utc) });
    const path = options.path ?? `/stars-above/?skydebug=1&skyUtc=${encodeURIComponent(utc)}${options.east ? '&facing=east' : ''}`;
    await p.goto(`${baseUrl}${path}`);
    if (!options.skipSkyWait) {
      await p.waitForFunction(() => window.__sky?.lightPollution.source === 'viirs');
      await p.waitForTimeout(750);
      if (!options.liveClock) await p.clock.pauseAt(new Date(await p.evaluate(() => Date.now() + 100)));
    }
    return { c, p };
  };

  const polarisPrompt = 'Which star barely moves?';
  const staticPrompt = 'Tap for trails';
  const hint = p => p.locator('.sky-discovery-hint');
  const text = async p => (await hint(p).locator('.sky-discovery-hint-action').allTextContents()).map(t => t.trim());
  const advance = (p, ms) => p.clock.runFor(ms);

  // 1. Desktop night: boxless floating hints, separate action & dismiss controls, double-click shield, direct taste
  {
    const { c, p } = await open();
    try {
      await advance(p, 1200);
      const texts = await text(p);
      assert(texts.includes(polarisPrompt) && texts.includes('Click to roast'), `desktop night shows trails and roast hints: ${texts.join(' | ')}`);
      const style = await hint(p).first().evaluate(e => {
        const s = getComputedStyle(e);
        return { border: s.borderTopWidth, bg: s.backgroundColor };
      });
      assert(style.border === '0px' && style.bg === 'rgba(0, 0, 0, 0)', `hints stay clean and boxless: ${JSON.stringify(style)}`);

      // Dismiss Polaris hint; fire hint remains
      const view = await p.evaluate(() => window.__sky.view);
      await p.locator('.sky-discovery-hint[data-hint-kind="trails"] button').click();
      await advance(p, 200);
      assert((await text(p)).join() === 'Click to roast', 'dismissing trails hint leaves fire hint intact');
      assert(await p.evaluate(v => JSON.stringify(window.__sky.view) === JSON.stringify(v) && !localStorage.getItem('stars-above-learned-trails'), view),
        'dismissal neither pans nor marks trails learned');

      // Rapid double click on "Click to roast" lights fire once and never extinguishes via fall-through
      const fireBox = await p.locator('.sky-discovery-hint[data-hint-kind="fire"] .sky-discovery-hint-action').boundingBox();
      await p.mouse.click(fireBox.x + fireBox.width / 2, fireBox.y + fireBox.height / 2);
      await p.mouse.click(fireBox.x + fireBox.width / 2, fireBox.y + fireBox.height / 2);
      await advance(p, 600);
      await advance(p, 800);
      await advance(p, 1300);
      assert(await p.locator('.campfire-decoration').getAttribute('data-fire-on') === 'true', 'double-clicking roast hint keeps fire lit');
      assert(await p.evaluate(() => localStorage.getItem('stars-above-learned-fire') === '1'), 'clicking roast hint lights fire and records learning');
      assert((await text(p)).join() === 'Click to taste', 'first ready marshmallow shows Click to taste');
      assert(await p.getByRole('button', { name: 'Eat roasted marshmallow', exact: true }).count() === 1, 'Eat roasted marshmallow remains unique for strict selectors');

      // Rapid double click on "Click to taste" eats once and never extinguishes fire
      const tasteBox = await p.locator('.sky-discovery-hint[data-hint-kind="taste"] .sky-discovery-hint-action').boundingBox();
      await p.mouse.click(tasteBox.x + tasteBox.width / 2, tasteBox.y + tasteBox.height / 2);
      await p.mouse.click(tasteBox.x + tasteBox.width / 2, tasteBox.y + tasteBox.height / 2);
      await advance(p, 300);
      await advance(p, 100);
      assert((await p.locator('.campfire-count').innerText()).trim() === 'Marshmallow 1', 'clicking taste hint eats the marshmallow directly');
      assert(await p.locator('.campfire-decoration').getAttribute('data-fire-on') === 'true', 'double-clicking taste hint keeps fire lit');
      assert(await p.evaluate(() => localStorage.getItem('stars-above-learned-taste') === '1'), 'confirmed bite marks taste learned');
      report.checks.push({ case: 'desktop night hints, double-click safety & direct taste' });
    } finally { await c.close(); }
  }

  // 2. Desktop night single-click coast + Hold to keep going + re-press seamless takeover
  {
    const { c, p } = await open();
    try {
      await advance(p, 1200);
      const button = p.locator('.sky-time-button');
      assert((await button.innerText()).trim() === 'Star trails', 'resting button reads Star trails');
      const b = await button.boundingBox();
      await p.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
      await p.mouse.down();
      await advance(p, 120);
      await p.mouse.up();
      await advance(p, 200);
      assert((await button.getAttribute('aria-pressed')) === 'false', 'aria-pressed clears on release while coasting');
      assert(await p.locator('.look-up-sky').getAttribute('data-time-holding') !== null, 'night short click enters smooth coast');
      await advance(p, 2700);
      const pill = await p.locator('.sky-time-pill').innerText();
      assert(pill.includes('m') && pill !== '+0m', `night short click coasts to meaningful trails: ${pill}`);
      assert((await text(p)).includes('Hold to keep going'), 'night click demo follows up with Hold to keep going');
      assert(await p.evaluate(() => localStorage.getItem('stars-above-learned-trails') === '1'), 'demo marks trails discovered');

      // Re-press takeover during an active coast continues accelerating past the demo window
      await p.mouse.down();
      await advance(p, 120);
      await p.mouse.up();
      await advance(p, 600);
      await p.mouse.down();
      await advance(p, 2600);
      assert((await button.getAttribute('aria-pressed')) === 'true', 're-pressing during coast takes over into manual hold');
      await p.mouse.up();
      await advance(p, 200);
      const laterPill = await p.locator('.sky-time-pill').innerText();
      assert(laterPill.includes('h'), `takeover hold accelerates beyond demo window: ${laterPill}`);
      assert(await p.evaluate(() => localStorage.getItem('stars-above-learned-trails-hold') === '1'), 'manual hold takeover marks trails-hold learned');
      report.checks.push({ case: 'night single-click coast & re-press takeover', pill, laterPill });
    } finally { await c.close(); }
  }

  // 3. Daytime Fudan: no Polaris prompt, no daytime auto-coast, Tonight at 22:00 direct footer shortcut
  {
    const { c, p } = await open({ utc: '2026-01-15T04:00:00Z', theme: 'light' });
    try {
      await advance(p, 1400);
      const texts = await text(p);
      assert(!texts.includes(polarisPrompt), 'daytime suppresses Polaris star-trail prompt');
      assert(texts.includes('Hold to watch time pass.'), 'daytime offers neutral time-pass star-trail prompt');
      assert(texts.includes('Click to roast'), 'daytime still offers campfire roast hint');
      const tonight = p.getByRole('button', { name: 'Tonight at 22:00', exact: true });
      assert(await tonight.isVisible(), 'Fudan daytime footer exposes Tonight at 22:00 directly');

      const button = p.locator('.sky-time-button');
      const b = await button.boundingBox();
      await p.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
      await p.mouse.down();
      await advance(p, 120);
      await p.mouse.up();
      await advance(p, 200);
      assert(await p.locator('.look-up-sky').getAttribute('data-time-holding') === null, 'daytime tap does not auto-coast');

      await tonight.click();
      await advance(p, 1400);
      const nightTexts = await text(p);
      assert(nightTexts.includes(polarisPrompt), `Tonight at 22:00 activates Polaris prompt: ${nightTexts.join(' | ')}`);
      const lightsOn = p.getByRole('button', { name: 'City lights on', exact: true });
      assert(await lightsOn.isVisible() && (await lightsOn.getAttribute('aria-pressed')) === 'true',
        'Tonight at 22:00 enters dark sky with active City lights on toggle');
      await lightsOn.click();
      await advance(p, 400);
      const dimCity = p.getByRole('button', { name: 'Dim the city', exact: true });
      assert(await dimCity.isVisible() && (await dimCity.getAttribute('aria-pressed')) === 'false',
        'toggling City lights on switches back to Dim the city');
      // Fudan location details sheet stays clean without duplicate light toggle
      await p.getByRole('button', { name: 'Fudan University, location details' }).click();
      const sheetText = await p.locator('.stars-above-location-sheet').innerText();
      assert(!sheetText.includes('Ideal dark sky') && !sheetText.includes('City sky'),
        `Fudan location sheet contains no duplicate light comparison controls: ${sheetText}`);
      await p.getByRole('button', { name: 'Close location details' }).click();
      report.checks.push({ case: 'daytime coherence, Tonight at 22:00 & deduplicated Dim the city toggle' });
    } finally { await c.close(); }
  }

  // 4. Mobile 375x812: at most one hint at a time, zero overlap, single-row coordinates
  {
    const { c, p } = await open({ mobile: true, width: 375 });
    try {
      await advance(p, 1400);
      assert((await hint(p).count()) === 1, '375px mobile displays at most one hint at a time');
      assert((await text(p)).join() === 'Tap to roast', 'mobile prioritizes campfire hint first');
      assert(!(await p.evaluate(() => document.documentElement.scrollWidth > innerWidth)), '375px mobile introduces no horizontal overflow');

      await p.locator('.sky-discovery-hint[data-hint-kind="fire"] .sky-discovery-hint-close').click();
      await advance(p, 250);
      assert((await hint(p).count()) === 1 && (await text(p)).join() === polarisPrompt, 'dismissing fire hint reveals Polaris hint on mobile');
      const caption = await hint(p).boundingBox();
      const live = await p.getByRole('button', { name: 'Back to live', exact: true }).boundingBox();
      assert(caption && live && caption.y + caption.height <= live.y + 0.5, 'mobile Polaris hint clears preview return button');

      const location = await p.locator('.stars-above-observation').evaluate(row => {
        const place = row.querySelector('.stars-above-place').getBoundingClientRect();
        const coordinates = row.querySelector('.stars-above-coordinates').getBoundingClientRect();
        return {
          text: row.querySelector('.stars-above-coordinates').textContent,
          right: coordinates.right,
          viewport: innerWidth,
          sameRow: Math.abs(place.y + place.height / 2 - coordinates.y - coordinates.height / 2) < 1,
        };
      });
      assert(location.text === '31.2989° N, 121.5035° E' && location.sameRow && location.right <= location.viewport,
        `375px coordinates stay single-row and inside viewport: ${JSON.stringify(location)}`);
      report.checks.push({ case: '375px mobile single-hint priority & layout' });
    } finally { await c.close(); }
  }

  // 5. Homepage invitation card -> auto-ignite; News preserves query params
  {
    const { c, p } = await open({ path: '/?skyUtc=2026-01-15T13:00:00Z', skipSkyWait: true, liveClock: true });
    try {
      await p.waitForSelector('.marshmallow-link');
      assert((await p.locator('.marshmallow-link').innerText()).includes('roast marshmallows'),
        'homepage invitation link renders cleanly');
      const newsHref = await p.locator('a', { hasText: 'under the stars' }).getAttribute('href');
      assert(newsHref && newsHref.includes('skyUtc=2026-01-15T13%3A00%3A00Z'), `News link preserves sky query: ${newsHref}`);
      await p.locator('.marshmallow-link').click();
      await p.waitForURL(/\/stars-above/);
      await p.waitForFunction(() => document.querySelector('.campfire-decoration')?.getAttribute('data-fire-on') === 'true', null, { timeout: 4000 });
      assert(await p.evaluate(() => !localStorage.getItem('stars-above-learned-fire')), 'auto-ignite does not falsely mark learned-fire');
      report.checks.push({ case: 'homepage invitation card auto-ignite & News query forwarding' });
    } finally { await c.close(); }
  }

  // 6. Mobile homepage first-screen visible top bar shortcut
  {
    const { c, p } = await open({ mobile: true, width: 375, path: '/', skipSkyWait: true, liveClock: true, theme: 'light' });
    try {
      await p.waitForSelector('.marshmallow-link');
      const topShortcut = p.locator('nav a[href^="/stars-above"]:visible');
      assert((await topShortcut.count()) === 1 && await topShortcut.isVisible(), 'mobile homepage top bar exposes visible Stars Above shortcut above the fold');
      assert(!(await p.evaluate(() => document.documentElement.scrollWidth > innerWidth)), 'mobile homepage has zero horizontal overflow at 375px');
      report.checks.push({ case: 'mobile homepage top bar & light mode' });
    } finally { await c.close(); }
  }

  // 7. Mobile 320px reduced motion: zero overlap between Reset preview, explore hint, long button, and campfire count
  {
    const { c, p } = await open({ mobile: true, reduced: true, width: 320 });
    try {
      await advance(p, 1400);
      await p.locator('.sky-discovery-hint[data-hint-kind="fire"] .sky-discovery-hint-action').click();
      await advance(p, 600);
      await advance(p, 800);
      await advance(p, 1300);
      await p.locator('.sky-discovery-hint[data-hint-kind="taste"] .sky-discovery-hint-action').click();
      await advance(p, 300);
      await advance(p, 100);
      assert((await text(p)).join() === staticPrompt, '320px reduced motion uses Tap for trails after campfire onboarding');
      await p.locator('.sky-time-button').press('Enter');
      await advance(p, 250);
      assert(await p.evaluate(() => localStorage.getItem('stars-above-learned-trails') === '1'), 'reduced static exposure marks trails learned');

      const reset = await p.getByRole('button', { name: 'Reset preview', exact: true }).boundingBox();
      const direction = await p.locator('.sky-direction-trigger').boundingBox();
      const action = await p.locator('.sky-time-button').boundingBox();
      const countBox = await p.locator('.campfire-count').boundingBox();
      assert(await p.locator('.sky-discovery-hint[data-hint-kind="explore"]').count() === 0, '320px explore hint stays hidden while campfire burns');
      assert(disjoint(reset, direction) && disjoint(action, direction), '320px static preview controls never intersect direction button');
      assert(disjoint(countBox, action) && disjoint(countBox, reset), '320px campfire count never intersects long trail button or reset button');
      assert(!(await p.evaluate(() => document.documentElement.scrollWidth > innerWidth)), '320px reduced motion has zero horizontal overflow');
      report.checks.push({ case: '320px mobile reduced motion zero overlap' });
    } finally { await c.close(); }
  }

  // 8. Double-clicking close (including outer ::after hit-edge) never falls through; flame center stays unobstructed while roasting/ready
  {
    const { c, p } = await open();
    try {
      await advance(p, 1200);
      const fireClose = await p.locator('.sky-discovery-hint[data-hint-kind="fire"] .sky-discovery-hint-close').boundingBox();
      assert(fireClose, 'fire close button renders');
      const fireEdgeX = fireClose.x + fireClose.width + 6;
      const fireEdgeY = fireClose.y + fireClose.height / 2;
      await p.mouse.click(fireEdgeX, fireEdgeY);
      await p.mouse.click(fireEdgeX, fireEdgeY);
      await advance(p, 120);
      assert(await p.locator('.campfire-decoration').getAttribute('data-fire-on') === 'false',
        'double-clicking outer edge of fire hint close never lights campfire');
      assert(await p.locator('.sky-discovery-hint[data-hint-kind="fire"]').count() === 0, 'fire hint dismissed');

      // Wait for shield expiry, then light via flame center and verify extinguishing works during roasting
      await advance(p, 500);
      const toggleBox = await p.locator('.campfire-toggle').boundingBox();
      const fireCx = toggleBox.x + toggleBox.width / 2;
      const fireCy = toggleBox.y + toggleBox.height / 2;
      await p.mouse.click(fireCx, fireCy);
      await advance(p, 600);
      await advance(p, 800);
      assert(await p.locator('.campfire-marshmallow.m-roasting').count() === 1, 'marshmallow entered roasting');
      await p.mouse.click(fireCx, fireCy);
      await advance(p, 350);
      assert(await p.locator('.campfire-decoration').getAttribute('data-fire-on') === 'false',
        'clicking campfire center cleanly extinguishes while roasting');

      // Relight, reach first ready marshmallow, double-click outer edge of taste close without extinguishing or eating
      await p.mouse.click(fireCx, fireCy);
      await advance(p, 600);
      await advance(p, 800);
      await advance(p, 1300);
      const tasteClose = await p.locator('.sky-discovery-hint[data-hint-kind="taste"] .sky-discovery-hint-close').boundingBox();
      assert(tasteClose, 'taste close button renders');
      const tasteEdgeX = tasteClose.x + tasteClose.width + 6;
      const tasteEdgeY = tasteClose.y + tasteClose.height / 2;
      await p.mouse.click(tasteEdgeX, tasteEdgeY);
      await p.mouse.click(tasteEdgeX, tasteEdgeY);
      await advance(p, 120);
      assert(await p.locator('.campfire-decoration').getAttribute('data-fire-on') === 'true',
        'double-clicking outer edge of taste hint close never extinguishes campfire');
      assert(await p.locator('.campfire-count').count() === 0, 'dismissing taste hint does not eat marshmallow');

      // Wait for shield expiry, verify clicking flame center extinguishes cleanly while marshmallow is ready
      await advance(p, 500);
      await p.mouse.click(fireCx, fireCy);
      await advance(p, 350);
      assert(await p.locator('.campfire-decoration').getAttribute('data-fire-on') === 'false',
        'clicking campfire center cleanly extinguishes while marshmallow is ready');
      report.checks.push({ case: 'close double-click shield & flame center clearance' });
    } finally { await c.close(); }
  }

  // 9. 320px after static trails while fire burns: explore stays hidden and 2nd marshmallow is directly edible at its center
  {
    const { c, p } = await open({ mobile: true, reduced: true, width: 320 });
    try {
      await advance(p, 1400);
      await p.locator('.sky-discovery-hint[data-hint-kind="fire"] .sky-discovery-hint-action').click();
      await advance(p, 600);
      await advance(p, 800);
      await advance(p, 1300);
      await p.locator('.sky-discovery-hint[data-hint-kind="taste"] .sky-discovery-hint-action').click();
      await advance(p, 350);
      await p.locator('.sky-time-button').press('Enter');
      await advance(p, 600);
      await advance(p, 800);
      await advance(p, 1300);
      assert(await p.locator('.campfire-marshmallow.m-ready').count() === 1, 'second marshmallow reaches ready on 320px');
      assert(await p.locator('.sky-discovery-hint[data-hint-kind="explore"]').count() === 0,
        'explore hint stays hidden while campfire burns in view');

      const secondCenter = await p.evaluate(() => {
        const body = document.querySelector('.campfire-marshmallow-body ellipse');
        const rect = body.getBoundingClientRect();
        return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
      });
      await p.touchscreen.tap(secondCenter.x, secondCenter.y);
      await advance(p, 350);
      assert((await p.locator('.campfire-count').innerText()).trim() === 'Marshmallows 2',
        '2nd marshmallow on 320px is unobstructed and directly edible');
      assert(await p.locator('.campfire-decoration').getAttribute('data-fire-on') === 'true',
        'eating 2nd marshmallow keeps fire burning');

      // Once extinguished, explore hint can surface cleanly above Reset preview
      const toggleBox = await p.locator('.campfire-toggle').boundingBox();
      await p.touchscreen.tap(toggleBox.x + toggleBox.width / 2, toggleBox.y + toggleBox.height / 2);
      await advance(p, 350);
      const exploreBox = await p.locator('.sky-discovery-hint[data-hint-kind="explore"]').boundingBox();
      const resetBox = await p.getByRole('button', { name: 'Reset preview', exact: true }).boundingBox();
      assert(exploreBox && disjoint(exploreBox, resetBox), 'explore hint appears cleanly after extinguishing and clears Reset preview');
      report.checks.push({ case: '320px 2nd marshmallow unobstructed after static trails' });
    } finally { await c.close(); }
  }

  // 10. Switching theme mid-coast keeps .look-up-star-focus at 0 until coast settles
  {
    const { c, p } = await open();
    try {
      await advance(p, 1200);
      const button = p.locator('.sky-time-button');
      const b = await button.boundingBox();
      await p.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
      await p.mouse.down();
      await advance(p, 120);
      await p.mouse.up();
      await advance(p, 200);
      assert(await p.locator('.look-up-sky').getAttribute('data-time-holding') !== null, 'coast is active');
      assert(await p.locator('.look-up-star-focus').count() === 0, 'no star focus buttons during coast');

      const themeButton = p.locator('button[title^="Current theme:"]:visible');
      await themeButton.click();
      await themeButton.click();
      await advance(p, 120);
      assert(!(await p.evaluate(() => document.documentElement.classList.contains('dark'))), 'theme switched to light mid-coast');
      assert(await p.locator('.look-up-star-focus').count() === 0, 'theme switch mid-coast does not repopulate stale focusable stars');
      assert(await p.locator('.look-up-sky').getAttribute('data-time-holding') !== null, 'coast continues after theme switch');

      await advance(p, 2600);
      assert(await p.locator('.look-up-star-focus').count() > 0, 'focusable stars repopulate after coast settles');
      report.checks.push({ case: 'theme switch mid-coast keeps focusable stars cleared' });
    } finally { await c.close(); }
  }

  // 11. Enabling reduced motion mid-hold (outside pointer release, Space/Enter keyboard repeat) never jumps +1h; mid-eat reduced motion preserves timer; fresh click/key works after
  {
    const { c, p } = await open();
    try {
      await advance(p, 1200);
      await p.locator('.sky-discovery-hint[data-hint-kind="fire"] .sky-discovery-hint-action').click();
      await advance(p, 600);
      await advance(p, 800);
      await advance(p, 1300);
      assert(await p.evaluate(() => getComputedStyle(document.querySelector('.campfire-marshmallow-body')).animationName === 'marshmallow-sway'),
        'marshmallow sways before reduced motion');

      const waitReduced = () => p.waitForFunction(() => document.querySelector('.sky-time-button')?.textContent?.includes('Show 1 hour of trails'));
      const waitNormal = () => p.waitForFunction(() => document.querySelector('.sky-time-button')?.textContent?.includes('Star trails'));

      // 11a. Pointer hold -> dynamic reduced motion -> release OUTSIDE button must NOT jump +1h
      const button = p.locator('.sky-time-button');
      const b = await button.boundingBox();
      await p.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
      await p.mouse.down();
      await advance(p, 350);
      await p.emulateMedia({ reducedMotion: 'reduce' });
      await waitReduced();
      await p.mouse.move(b.x + b.width + 60, b.y - 40);
      await p.mouse.up();
      await advance(p, 200);
      const afterPointerOutsidePill = (await p.locator('.sky-time-pill').innerText()).trim();
      assert(!afterPointerOutsidePill.includes('1h'), `outside pointer release after mid-hold reduced motion must not jump +1h: ${afterPointerOutsidePill}`);
      assert(await p.evaluate(() => getComputedStyle(document.querySelector('.campfire-marshmallow-body')).animationName === 'none'),
        'dynamic reduced motion immediately halts marshmallow sway');

      // Fresh pointer click in reduced mode triggers static +1h exposure cleanly
      await button.click();
      await advance(p, 200);
      const freshClickPill = (await p.locator('.sky-time-pill').innerText()).trim();
      assert(freshClickPill.includes('1h'), `fresh click in reduced mode triggers +1h static exposure: ${freshClickPill}`);

      // 11b. Space hold -> dynamic reduced motion -> keyboard repeat -> release must NOT jump +1h
      await p.getByRole('button', { name: 'Reset preview', exact: true }).click();
      await p.emulateMedia({ reducedMotion: 'no-preference' });
      await waitNormal();
      await advance(p, 150);
      await button.focus();
      await p.keyboard.down('Space');
      await advance(p, 350);
      await p.emulateMedia({ reducedMotion: 'reduce' });
      await waitReduced();
      await p.evaluate(() => {
        const el = document.querySelector('.sky-time-button');
        el.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', code: 'Space', repeat: true, bubbles: true, cancelable: true }));
        el.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', code: 'Space', repeat: true, bubbles: true, cancelable: true }));
      });
      await p.keyboard.up('Space');
      await advance(p, 200);
      const afterSpacePill = (await p.locator('.sky-time-pill').innerText()).trim();
      assert(!afterSpacePill.includes('1h'), `Space repeat + release after mid-hold reduced motion must not jump +1h: ${afterSpacePill}`);

      await p.keyboard.press('Space');
      await advance(p, 200);
      const freshSpacePill = (await p.locator('.sky-time-pill').innerText()).trim();
      assert(freshSpacePill.includes('1h'), `fresh Space press in reduced mode triggers +1h static exposure: ${freshSpacePill}`);

      // 11c. Enter hold -> dynamic reduced motion -> two repeat keydowns -> release must NOT jump +1h/+2h
      await p.getByRole('button', { name: 'Reset preview', exact: true }).click();
      await p.emulateMedia({ reducedMotion: 'no-preference' });
      await waitNormal();
      await advance(p, 150);
      await button.focus();
      await p.keyboard.down('Enter');
      await advance(p, 350);
      await p.emulateMedia({ reducedMotion: 'reduce' });
      await waitReduced();
      await p.evaluate(() => {
        const el = document.querySelector('.sky-time-button');
        const e1 = new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', repeat: true, bubbles: true, cancelable: true });
        el.dispatchEvent(e1);
        if (!e1.defaultPrevented) el.click();
        const e2 = new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', repeat: true, bubbles: true, cancelable: true });
        el.dispatchEvent(e2);
        if (!e2.defaultPrevented) el.click();
      });
      await p.keyboard.up('Enter');
      await advance(p, 200);
      const afterEnterPill = (await p.locator('.sky-time-pill').innerText()).trim();
      assert(!afterEnterPill.includes('1h') && !afterEnterPill.includes('2h'), `Enter repeat + release after mid-hold reduced motion must not jump hours: ${afterEnterPill}`);

      await p.keyboard.press('Enter');
      await advance(p, 200);
      const freshEnterPill = (await p.locator('.sky-time-pill').innerText()).trim();
      assert(freshEnterPill.includes('1h'), `fresh Enter press in reduced mode triggers +1h static exposure: ${freshEnterPill}`);

      // 11d. Switching reduced motion 220ms into eating must NOT reset confirmation timer
      await p.emulateMedia({ reducedMotion: 'no-preference' });
      await waitNormal();
      await p.locator('.campfire-eat').click();
      await advance(p, 220);
      await p.emulateMedia({ reducedMotion: 'reduce' });
      await waitReduced();
      await advance(p, 80);
      assert((await p.locator('.campfire-count').innerText()).trim() === 'Marshmallow 1',
        'dynamic reduced motion mid-eating preserves confirmation timer without resetting');
      report.checks.push({ case: 'dynamic reduced motion mid-hold & mid-eat timer', afterPointerOutsidePill, afterSpacePill, afterEnterPill });
    } finally { await c.close(); }
  }

  // 11e. Switching to reduced motion right after coast clears Hold to keep going, and repeated Enter in reduced mode adds only +1h
  {
    const { c, p } = await open();
    try {
      await advance(p, 1200);
      const waitReduced = () => p.waitForFunction(() => document.querySelector('.sky-time-button')?.textContent?.includes('Show 1 hour of trails'));
      const tb = await p.locator('.sky-time-button').boundingBox();
      await p.mouse.move(tb.x + tb.width / 2, tb.y + tb.height / 2);
      await p.mouse.down();
      await advance(p, 120);
      await p.mouse.up();
      await advance(p, 2800);
      assert((await text(p)).includes('Hold to keep going'), 'coast demo shows Hold to keep going before reduced motion');
      await p.emulateMedia({ reducedMotion: 'reduce' });
      await waitReduced();
      await advance(p, 100);
      assert(!(await text(p)).includes('Hold to keep going'), 'enabling reduced motion clears Hold to keep going');
      await p.getByRole('button', { name: 'Reset preview', exact: true }).click();
      await advance(p, 100);
      await p.locator('.sky-time-button').focus();
      await p.evaluate(() => {
        const el = document.querySelector('.sky-time-button');
        for (let i = 0; i < 4; i++) {
          const ev = new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', repeat: i > 0, bubbles: true, cancelable: true });
          el.dispatchEvent(ev);
          if (!ev.defaultPrevented) el.click();
        }
      });
      await advance(p, 200);
      const reducedRepeatPill = (await p.locator('.sky-time-pill').innerText()).trim();
      assert(reducedRepeatPill === '+1h', `holding Enter in reduced mode fires only one +1h exposure: ${reducedRepeatPill}`);
      report.checks.push({ case: 'reduced motion clears holdMore & suppresses Enter repeat', reducedRepeatPill });
    } finally { await c.close(); }
  }

  // 12. Normal-motion 320px & 375px mobile: double-tap Tap to roast does not flash/dismiss trails; trails clears flame & 2nd marshmallow
  for (const width of [320, 375]) {
    const { c, p } = await open({ mobile: true, width });
    try {
      await advance(p, 1400);
      const roastAction = p.locator('.sky-discovery-hint[data-hint-kind="fire"] .sky-discovery-hint-action');
      const rb = await roastAction.boundingBox();
      await p.touchscreen.tap(rb.x + rb.width / 2, rb.y + rb.height / 2);
      await p.touchscreen.tap(rb.x + rb.width / 2, rb.y + rb.height / 2);
      await advance(p, 200);
      assert(await p.locator('.campfire-decoration').getAttribute('data-fire-on') === 'true', `${width}px double-tap roast keeps fire lit`);
      assert(await p.locator('.sky-discovery-hint[data-hint-kind="trails"]').count() === 0,
        `${width}px trails hint does not flash prematurely before first taste`);

      // First marshmallow ready -> taste it -> Polaris hint appears in left column clear of flame & 2nd marshmallow
      await advance(p, 500);
      await advance(p, 800);
      await advance(p, 1300);
      await p.locator('.sky-discovery-hint[data-hint-kind="taste"] .sky-discovery-hint-action').click();
      await advance(p, 300);
      await advance(p, 100);
      assert((await p.locator('.campfire-count').innerText()).trim() === 'Marshmallow 1', `${width}px eats first marshmallow`);
      assert((await text(p)).join() === polarisPrompt, `${width}px shows Polaris hint after first taste`);

      // Wait for 2nd marshmallow ready while Polaris hint is visible
      await advance(p, 600);
      await advance(p, 800);
      await advance(p, 1300);
      const geom = await p.evaluate(() => {
        const trails = document.querySelector('.sky-discovery-hint[data-hint-kind="trails"]').getBoundingClientRect();
        const fire = document.querySelector('.campfire-toggle').getBoundingClientRect();
        const m = document.querySelector('.campfire-marshmallow-body ellipse').getBoundingClientRect();
        return {
          trailsRight: trails.right,
          fireCx: fire.left + fire.width / 2,
          fireCy: fire.top + fire.height / 2,
          mCx: m.left + m.width / 2,
          mCy: m.top + m.height / 2,
        };
      });
      assert(geom.trailsRight + 4 < geom.fireCx, `${width}px Polaris hint stays left of flame center: ${JSON.stringify(geom)}`);
      await p.touchscreen.tap(geom.mCx, geom.mCy);
      await advance(p, 350);
      assert((await p.locator('.campfire-count').innerText()).trim() === 'Marshmallows 2',
        `${width}px 2nd marshmallow tappable while Polaris hint is visible`);
      await p.touchscreen.tap(geom.fireCx, geom.fireCy);
      await advance(p, 350);
      assert(await p.locator('.campfire-decoration').getAttribute('data-fire-on') === 'false',
        `${width}px flame center extinguishes cleanly while Polaris hint is visible`);
      report.checks.push({ case: `${width}px normal-motion trails clearance & double-tap roast`, geom });
    } finally { await c.close(); }
  }

  // 12b. Live 375x812 night sky (no Back to live): tapping visible left lobe of flame extinguishes fire without hitting trails hint
  {
    const { c, p } = await open({ mobile: true, width: 375, height: 812, path: '/stars-above/?skydebug=1' });
    try {
      await advance(p, 1400);
      await p.locator('.sky-discovery-hint[data-hint-kind="fire"] .sky-discovery-hint-action').tap();
      await advance(p, 600);
      await advance(p, 800);
      await advance(p, 1300);
      await p.locator('.sky-discovery-hint[data-hint-kind="taste"] .sky-discovery-hint-action').tap();
      await advance(p, 300);
      await advance(p, 100);
      assert((await text(p)).join() === polarisPrompt, 'live 375x812 shows Polaris hint after first taste');
      const leftFlame = await p.evaluate(() => {
        const fire = document.querySelector('.campfire-toggle').getBoundingClientRect();
        return { x: fire.left + fire.width / 2 - 17, y: fire.top + fire.height / 2 };
      });
      await p.touchscreen.tap(leftFlame.x, leftFlame.y);
      await advance(p, 350);
      assert(await p.locator('.campfire-decoration').getAttribute('data-fire-on') === 'false',
        'live 375x812 tapping visible left flame lobe extinguishes fire instead of dismissing trails hint');
      assert((await text(p)).join() === polarisPrompt, 'live 375x812 trails hint remains intact after left-flame extinguish');
      report.checks.push({ case: 'live 375x812 left-flame tap clears trails hint', leftFlame });
    } finally { await c.close(); }
  }

  // 13. Tall phones (412x915, 430x932) & short landscape (568x320, 480x320): real-clock deterministic 3rd-bite toast is opaque, clears count, and stays inside sky clip
  await Promise.all([[412, 915, false], [430, 932, false], [568, 320, true], [480, 320, true]].map(async ([width, height, landscape]) => {
    const c = await page.context().browser().newContext({
      viewport: { width, height },
      hasTouch: true,
      isMobile: true,
      reducedMotion: 'no-preference',
      deviceScaleFactor: 1,
      timezoneId: 'Asia/Shanghai',
    });
    await c.addInitScript(() => {
      localStorage.setItem('theme-storage', JSON.stringify({ state: { theme: 'dark' }, version: 0 }));
      Math.random = () => 0.2;
    });
    const p = await c.newPage();
    p.on('pageerror', e => report.errors.push(e.message));
    const utc = '2026-01-15T13:00:00Z';
    await p.goto(`${baseUrl}/stars-above/?skydebug=1&skyUtc=${encodeURIComponent(utc)}`);
    await p.waitForFunction(() => window.__sky?.lightPollution.source === 'viirs');
    try {
      await p.locator('.campfire-toggle').tap();
      for (let i = 1; i <= 3; i++) {
        await p.waitForSelector('.campfire-marshmallow.m-ready');
        await p.locator('.campfire-eat').tap();
        await p.waitForFunction(n => document.querySelector('.campfire-count')?.textContent?.trim() === (n === 1 ? 'Marshmallow 1' : `Marshmallows ${n}`), i);
      }
      await p.waitForFunction(() => {
        const toast = document.querySelector('.campfire-notification');
        return Boolean(toast && toast.textContent?.includes('A Taste of the Stars') && Number(getComputedStyle(toast).opacity) > 0.9);
      }, null, { timeout: 3000 });
      const toastInfo = await p.evaluate(() => {
        const toast = document.querySelector('.campfire-notification');
        const sky = document.querySelector('.look-up-sky').getBoundingClientRect();
        const count = document.querySelector('.campfire-count').getBoundingClientRect();
        const flames = document.querySelector('.campfire-flames')?.getBoundingClientRect() ?? null;
        const marshmallow = document.querySelector('.campfire-marshmallow-body ellipse')?.getBoundingClientRect() ?? null;
        const ach = document.querySelector('.campfire-log-trigger')?.getBoundingClientRect() ?? null;
        const dir = document.querySelector('.sky-direction-trigger')?.getBoundingClientRect() ?? null;
        const rect = r => r ? { x: r.x, y: r.y, width: r.width, height: r.height } : null;
        if (!toast) return null;
        return {
          text: toast.textContent,
          opacity: Number(getComputedStyle(toast).opacity),
          box: rect(toast.getBoundingClientRect()),
          sky: rect(sky),
          count: rect(count),
          flames: rect(flames),
          marshmallow: rect(marshmallow),
          ach: rect(ach),
          dir: rect(dir),
        };
      });
      assert(toastInfo && toastInfo.text.includes('A Taste of the Stars') && toastInfo.opacity > 0.9,
        `${width}x${height} 3rd-bite achievement toast is visibly rendered: ${JSON.stringify(toastInfo)}`);
      assert(toastInfo.box.y >= toastInfo.sky.y - 0.5 && toastInfo.box.y + toastInfo.box.height <= toastInfo.sky.y + toastInfo.sky.height + 0.5,
        `${width}x${height} achievement toast stays inside sky clip: ${JSON.stringify(toastInfo)}`);
      assert(toastInfo.count.y >= toastInfo.sky.y - 0.5 && toastInfo.count.y + toastInfo.count.height <= toastInfo.sky.y + toastInfo.sky.height + 0.5,
        `${width}x${height} campfire count stays inside sky clip: ${JSON.stringify(toastInfo)}`);
      if (!landscape) {
        assert(toastInfo.box.y + toastInfo.box.height <= toastInfo.count.y - 12,
          `${width}x${height} achievement toast clears Marshmallows 3 count: ${JSON.stringify(toastInfo)}`);
      } else {
        assert(disjoint(toastInfo.box, toastInfo.count), `${width}x${height} landscape toast clears campfire count`);
        assert(!toastInfo.flames || disjoint(toastInfo.box, toastInfo.flames), `${width}x${height} landscape toast clears flames`);
        assert(!toastInfo.marshmallow || disjoint(toastInfo.box, toastInfo.marshmallow), `${width}x${height} landscape toast clears marshmallow`);
        assert(!toastInfo.ach || disjoint(toastInfo.box, toastInfo.ach), `${width}x${height} landscape toast clears Achievements`);
        assert(!toastInfo.dir || disjoint(toastInfo.box, toastInfo.dir), `${width}x${height} landscape toast clears North`);
        // Verify Grid center tap works cleanly on 568x320 without any hint covering it
        const grid = p.locator('.sky-guides-toggle');
        const gb = await grid.boundingBox();
        await p.touchscreen.tap(gb.x + gb.width / 2, gb.y + gb.height / 2);
        assert((await grid.getAttribute('aria-pressed')) === 'true', `${width}x${height} Grid button is unobstructed by hints`);
      }
      report.checks.push({ case: `${width}x${height} 3rd-bite toast visibility & clearance`, opacity: toastInfo.opacity, gap: Math.round(toastInfo.count.y - (toastInfo.box.y + toastInfo.box.height)) });
    } finally { await c.close(); }
  }));

  // 14. Mobile top-bar Stars Above shortcut and brand logo close open hamburger menu & shortcut stays transparent
  {
    const { c, p } = await open({ mobile: true, width: 375, path: '/', skipSkyWait: true, liveClock: true, theme: 'dark' });
    try {
      await p.waitForSelector('.marshmallow-link');
      const menuBtn = p.getByRole('button', { name: 'Open main menu' });
      const shortcut = p.locator('nav a[href^="/stars-above"]:visible').first();
      const homeBg = await shortcut.evaluate(el => getComputedStyle(el).backgroundColor);
      assert(homeBg === 'rgba(0, 0, 0, 0)', `mobile shortcut on homepage has transparent background: ${homeBg}`);
      assert((await menuBtn.getAttribute('aria-expanded')) === 'false', 'mobile menu starts closed');

      await menuBtn.tap();
      await p.waitForFunction(() => document.querySelector('nav button[aria-expanded]')?.getAttribute('aria-expanded') === 'true');
      await shortcut.tap();
      await p.waitForURL(/\/stars-above/);
      await p.waitForTimeout(350);
      assert((await menuBtn.getAttribute('aria-expanded')) === 'false', 'tapping top-bar Stars Above shortcut closes open mobile menu');
      const activeBg = await p.locator('nav a[href^="/stars-above"]:visible').first().evaluate(el => getComputedStyle(el).backgroundColor);
      assert(activeBg === 'rgba(0, 0, 0, 0)', `active mobile shortcut on /stars-above has transparent background: ${activeBg}`);

      // Opening menu on /stars-above and tapping the brand logo also closes the menu
      await menuBtn.tap();
      await p.waitForFunction(() => document.querySelector('nav button[aria-expanded]')?.getAttribute('aria-expanded') === 'true');
      await p.locator('nav a:has(img)').first().tap();
      await p.waitForURL(u => u.pathname === '/');
      await p.waitForTimeout(350);
      assert((await menuBtn.getAttribute('aria-expanded')) === 'false', 'tapping brand logo closes open mobile menu');
      report.checks.push({ case: 'mobile top-bar shortcut & logo close menu + transparent bg', homeBg, activeBg });
    } finally { await c.close(); }
  }

  // 15. Horizontal & diagonal pans (320x568 left 52px; 375x812 & 430x932 left 90px down 20px): neither trails hint nor Back to live intercepts campfire taps
  for (const [width, height, dx, dy] of [[320, 568, -52, 0], [375, 812, -90, 20], [430, 932, -90, 20]]) {
    const c = await page.context().browser().newContext({
      viewport: { width, height },
      hasTouch: true,
      isMobile: true,
      reducedMotion: 'no-preference',
      deviceScaleFactor: 1,
      timezoneId: 'Asia/Shanghai',
    });
    await c.addInitScript(() => {
      localStorage.setItem('theme-storage', JSON.stringify({ state: { theme: 'dark' }, version: 0 }));
      Math.random = () => 0.2;
    });
    const p = await c.newPage();
    p.on('pageerror', e => report.errors.push(e.message));
    const utc = '2026-01-15T13:00:00Z';
    await p.clock.install({ time: new Date(utc) });
    await p.goto(`${baseUrl}/stars-above/?skydebug=1&skyUtc=${encodeURIComponent(utc)}`);
    await p.waitForFunction(() => window.__sky?.lightPollution.source === 'viirs');
    await p.waitForTimeout(750);
    await p.clock.pauseAt(new Date(await p.evaluate(() => Date.now() + 100)));
    try {
      await advance(p, 1400);
      await p.locator('.sky-discovery-hint[data-hint-kind="fire"] .sky-discovery-hint-action').tap();
      await advance(p, 600);
      await advance(p, 800);
      await advance(p, 1300);
      await p.locator('.sky-discovery-hint[data-hint-kind="taste"] .sky-discovery-hint-action').tap();
      await advance(p, 300);
      await advance(p, 100);
      assert((await p.locator('.campfire-count').innerText()).trim() === 'Marshmallow 1', `${width}x${height} ate 1st marshmallow before pan`);

      const dragStart = { x: Math.round(width * 0.65), y: 200 };
      await p.mouse.move(dragStart.x, dragStart.y);
      await p.mouse.down();
      await p.mouse.move(dragStart.x + dx, dragStart.y + dy, { steps: 6 });
      await p.mouse.up();
      await advance(p, 600);
      await advance(p, 800);
      await advance(p, 1300);
      assert(await p.locator('.sky-discovery-hint[data-hint-kind="trails"]').count() === 0,
        `${width}x${height} trails hint suppresses when panned campfire enters its zone`);

      const pannedTargets = await p.evaluate(() => {
        const fire = document.querySelector('.campfire-toggle').getBoundingClientRect();
        const m = document.querySelector('.campfire-marshmallow-body ellipse').getBoundingClientRect();
        return {
          fireCx: fire.left + fire.width / 2,
          fireCy: fire.top + fire.height / 2,
          mCx: m.left + m.width / 2,
          mCy: m.top + m.height / 2,
        };
      });
      await p.touchscreen.tap(pannedTargets.mCx, pannedTargets.mCy);
      await advance(p, 350);
      assert((await p.locator('.campfire-count').innerText()).trim() === 'Marshmallows 2',
        `${width}x${height} 2nd marshmallow tappable after pan (${dx}, ${dy})`);
      assert(await p.getByRole('button', { name: 'Back to live', exact: true }).isVisible(),
        `${width}x${height} tapping panned marshmallow does not trigger Back to live`);
      await p.touchscreen.tap(pannedTargets.fireCx, pannedTargets.fireCy);
      await advance(p, 350);
      assert(await p.locator('.campfire-decoration').getAttribute('data-fire-on') === 'false',
        `${width}x${height} flame center extinguishes cleanly after pan (${dx}, ${dy})`);
      report.checks.push({ case: `${width}x${height} panned (${dx},${dy}) campfire & Back to live clear` });
    } finally { await c.close(); }
  }

  // 16. After eating, reduced trails, and extinguishing on 375x812 & 430x932, explore hint never blocks relighting campfire
  for (const [width, height] of [[375, 812], [430, 932]]) {
    const c = await page.context().browser().newContext({
      viewport: { width, height },
      hasTouch: true,
      isMobile: true,
      reducedMotion: 'reduce',
      deviceScaleFactor: 1,
      timezoneId: 'Asia/Shanghai',
    });
    await c.addInitScript(() => {
      localStorage.setItem('theme-storage', JSON.stringify({ state: { theme: 'dark' }, version: 0 }));
    });
    const p = await c.newPage();
    p.on('pageerror', e => report.errors.push(e.message));
    const utc = '2026-01-15T13:00:00Z';
    await p.clock.install({ time: new Date(utc) });
    await p.goto(`${baseUrl}/stars-above/?skydebug=1&skyUtc=${encodeURIComponent(utc)}`);
    await p.waitForFunction(() => window.__sky?.lightPollution.source === 'viirs');
    await p.waitForTimeout(750);
    await p.clock.pauseAt(new Date(await p.evaluate(() => Date.now() + 100)));
    try {
      await advance(p, 1400);
      await p.locator('.sky-discovery-hint[data-hint-kind="fire"] .sky-discovery-hint-action').tap();
      await advance(p, 600);
      await advance(p, 800);
      await advance(p, 1300);
      await p.locator('.sky-discovery-hint[data-hint-kind="taste"] .sky-discovery-hint-action').tap();
      await advance(p, 300);
      await advance(p, 100);
      await p.locator('.sky-time-button').tap();
      await advance(p, 250);
      const fireBox = await p.locator('.campfire-toggle').boundingBox();
      await p.touchscreen.tap(fireBox.x + fireBox.width / 2, fireBox.y + fireBox.height / 2);
      await advance(p, 350);
      assert(await p.locator('.campfire-decoration').getAttribute('data-fire-on') === 'false', `${width}x${height} fire extinguished`);
      const exploreBox = await p.locator('.sky-discovery-hint[data-hint-kind="explore"]').boundingBox();
      assert(exploreBox && exploreBox.x > fireBox.x + fireBox.width / 2 + 12,
        `${width}x${height} explore hint stays strictly right of campfire center: explore=${JSON.stringify(exploreBox)} fire=${JSON.stringify(fireBox)}`);
      await p.touchscreen.tap(fireBox.x + fireBox.width / 2, fireBox.y + fireBox.height / 2);
      await advance(p, 250);
      assert(await p.locator('.campfire-decoration').getAttribute('data-fire-on') === 'true',
        `${width}x${height} single tap relights campfire cleanly while explore hint is visible`);
      report.checks.push({ case: `${width}x${height} explore hint clears campfire relight` });
    } finally { await c.close(); }
  }

  // 17. Touch tap on Dim the city / City lights on keeps accent color accurate (no sticky :hover reversal) & 320px China unclipped
  for (const width of [320, 375]) {
    const { c, p } = await open({ mobile: true, width, height: 812 });
    try {
      await advance(p, 1200);
      const colors = await p.evaluate(() => {
        const root = getComputedStyle(document.documentElement);
        const probe = (val) => {
          const d = document.createElement('span');
          d.style.color = val;
          document.body.appendChild(d);
          const out = getComputedStyle(d).color;
          d.remove();
          return out;
        };
        return { accent: probe(root.getPropertyValue('--accent').trim()) };
      });
      const dimBtn = p.getByRole('button', { name: 'Dim the city', exact: true });
      await dimBtn.tap();
      await advance(p, 200);
      const activeBtn = p.getByRole('button', { name: 'City lights on', exact: true });
      const activeColor = await activeBtn.evaluate(el => getComputedStyle(el).color);
      assert(activeColor === colors.accent, `${width}px active City lights on stays accent color after touch tap (${activeColor} vs ${colors.accent})`);
      await activeBtn.tap();
      await advance(p, 200);
      const idleColor = await dimBtn.evaluate(el => getComputedStyle(el).color);
      assert(idleColor !== colors.accent, `${width}px inactive Dim the city does not stick to accent color after touch tap (${idleColor})`);

      if (width === 320) {
        const obs = await p.locator('.stars-above-observation').evaluate(row => {
          const wrap = row.querySelector('.stars-above-place-country').getBoundingClientRect();
          const country = row.querySelector('.stars-above-country').getBoundingClientRect();
          const coords = row.querySelector('.stars-above-coordinates').getBoundingClientRect();
          return { countryRight: country.right, wrapRight: wrap.right, coordsRight: coords.right, viewport: innerWidth };
        });
        assert(obs.countryRight <= obs.wrapRight + 0.5 && obs.coordsRight <= obs.viewport + 0.5,
          `320px China country label stays unclipped: ${JSON.stringify(obs)}`);
      }
      report.checks.push({ case: `${width}px touch lighting color & footer clip`, activeColor, idleColor });
    } finally { await c.close(); }
  }

  // 18. Snapped star hover label & constellation preview agree (800x600 Aludra vs Puppis)
  {
    const { c, p } = await open({
      width: 800,
      height: 600,
      path: '/stars-above/?skyUtc=2026-01-15T13:00:00Z&bortle=1&facing=south&skydebug=1',
      liveClock: true,
      skipSkyWait: true,
    });
    try {
      await p.waitForFunction(() => window.__sky?.rendered?.length > 0);
      await p.waitForTimeout(750);
      await p.mouse.move(166, 325);
      await p.waitForTimeout(300);
      const hoverState = await p.evaluate(() => ({
        label: document.querySelector('.look-up-label')?.textContent?.trim() ?? '',
        constellations: [...document.querySelectorAll('.constellation-preview g')].map(g => g.dataset.constellation),
      }));
      assert(hoverState.label.includes('Aludra') && hoverState.constellations.includes('CMa') && !hoverState.constellations.includes('Pup'),
        `snapped star hover label and constellation preview agree: ${JSON.stringify(hoverState)}`);
      report.checks.push({ case: 'snapped star label & constellation preview sync', hoverState });
    } finally { await c.close(); }
  }

  // 18b. Named star without visible constellation segments (Yed Prior in Oph) suppresses unrelated Serpens preview
  {
    const { c, p } = await open({
      width: 800,
      height: 600,
      path: '/stars-above/?skydebug=1&skyUtc=2026-04-11T13:00:00Z&bortle=1&facing=east',
      liveClock: true,
      skipSkyWait: true,
    });
    try {
      await p.waitForFunction(() => window.__sky?.rendered?.length > 0);
      await p.waitForTimeout(750);
      await p.mouse.move(432, 468);
      await p.waitForTimeout(300);
      const hoverState = await p.evaluate(() => ({
        label: document.querySelector('.look-up-label')?.textContent?.trim() ?? '',
        constellations: [...document.querySelectorAll('.constellation-preview g')].map(g => g.dataset.constellation),
      }));
      assert(hoverState.label.includes('Yed Prior') && !hoverState.constellations.includes('Ser'),
        `named star without visible constellation segments suppresses unrelated preview: ${JSON.stringify(hoverState)}`);
      report.checks.push({ case: 'named star suppresses unrelated constellation preview', hoverState });
    } finally { await c.close(); }
  }

  // 19. Short-landscape right-panned rare & 3rd-bite toasts clear Back to live, count, flames, Achievements, and North
  for (const cfg of [
    { width: 480, height: 320, dx: 30, reduced: false, roll: 0.96, bites: 1, expect: 'Make a Wish at the Marshmallowids' },
    { width: 480, height: 320, dx: 60, reduced: true, roll: 0.96, bites: 1, expect: 'Make a Wish at the Marshmallowids' },
    { width: 430, height: 320, dx: 40, reduced: false, roll: 0.96, bites: 1, expect: 'Make a Wish at the Marshmallowids' },
    { width: 430, height: 320, dx: 100, reduced: true, roll: 0.2, bites: 3, expect: 'A Taste of the Stars' },
  ]) {
    const c = await page.context().browser().newContext({
      viewport: { width: cfg.width, height: cfg.height },
      hasTouch: true,
      isMobile: true,
      reducedMotion: cfg.reduced ? 'reduce' : 'no-preference',
      deviceScaleFactor: 1,
      timezoneId: 'Asia/Shanghai',
    });
    await c.addInitScript(roll => {
      localStorage.setItem('theme-storage', JSON.stringify({ state: { theme: 'dark' }, version: 0 }));
      Math.random = () => roll;
    }, cfg.roll);
    const p = await c.newPage();
    p.on('pageerror', e => report.errors.push(e.message));
    await p.goto(`${baseUrl}/stars-above/?skydebug=1&skyUtc=2026-01-15T13%3A00%3A00Z`);
    await p.waitForFunction(() => window.__sky?.lightPollution.source === 'viirs');
    try {
      await p.mouse.move(100, 100);
      await p.mouse.down();
      await p.mouse.move(100 + cfg.dx, 100, { steps: 5 });
      await p.mouse.up();
      await p.locator('.campfire-toggle').tap();
      for (let b = 1; b <= cfg.bites; b++) {
        await p.waitForSelector('.campfire-marshmallow.m-ready');
        await p.locator('.campfire-eat').tap();
        await p.waitForFunction(n => document.querySelector('.campfire-count')?.textContent?.trim() === (n === 1 ? 'Marshmallow 1' : `Marshmallows ${n}`), b);
      }
      await p.waitForFunction(expect => {
        const el = document.querySelector('.campfire-notification');
        return Boolean(el && el.textContent?.includes(expect) && Number(getComputedStyle(el).opacity) > 0.9);
      }, cfg.expect, { timeout: 4000 });
      const info = await p.evaluate(() => {
        const rect = s => { const r = document.querySelector(s)?.getBoundingClientRect(); return r ? { x: r.x, y: r.y, width: r.width, height: r.height } : null; };
        return {
          toast: rect('.campfire-notification'),
          sky: rect('.look-up-sky'),
          count: rect('.campfire-count'),
          flames: rect('.campfire-flames'),
          ach: rect('.campfire-log-trigger'),
          grid: rect('.sky-guides-toggle'),
          dir: rect('.sky-direction-trigger'),
          ret: rect('.sky-time-return'),
        };
      });
      assert(info.toast && info.toast.y >= info.sky.y - 0.5 && info.toast.y + info.toast.height <= info.sky.y + info.sky.height + 0.5,
        `${cfg.width}x${cfg.height} (dx=${cfg.dx}, reduced=${cfg.reduced}, bites=${cfg.bites}) toast stays inside sky: ${JSON.stringify(info)}`);
      assert(disjoint(info.toast, info.count) && disjoint(info.toast, info.flames) && disjoint(info.toast, info.ach) &&
        disjoint(info.toast, info.grid) && disjoint(info.toast, info.dir) && (!info.ret || disjoint(info.toast, info.ret)),
        `${cfg.width}x${cfg.height} (dx=${cfg.dx}, reduced=${cfg.reduced}, bites=${cfg.bites}) toast clears controls: ${JSON.stringify(info)}`);
      report.checks.push({ case: `${cfg.width}x${cfg.height} dx=${cfg.dx} reduced=${cfg.reduced} bites=${cfg.bites} toast clearance` });
    } finally { await c.close(); }
  }

  // 20. Exact sunrise boundary (2026-12-24T22:51:55Z) immediately shows Tonight at 22:00 matching skyStore
  {
    const { c, p } = await open({ utc: '2026-12-24T22:51:55Z', theme: 'light' });
    try {
      assert(await p.getByRole('button', { name: 'Tonight at 22:00', exact: true }).isVisible(),
        'sunrise boundary shows Tonight at 22:00 immediately without minute lag');
      assert(await p.getByRole('button', { name: 'Dim the city', exact: true }).count() === 0,
        'sunrise boundary does not leave stale unresponsive Dim the city button');
      report.checks.push({ case: 'exact sunrise boundary footer sync' });
    } finally { await c.close(); }
  }

  // 21. Narrow homepage footer (320px/330px/340px/389px default & preview) keeps update date unclipped and Random sky shows Fudan reset label
  for (const [width, path] of [[320, '/'], [330, '/?skyUtc=2026-01-15T13:00:00Z'], [340, '/'], [389, '/']]) {
    const { c, p } = await open({ mobile: true, width, height: 812, path, skipSkyWait: true, liveClock: true });
    try {
      await p.waitForSelector('.sky-observation');
      const truncated = await p.locator('.sky-observation').evaluate(el => el.scrollWidth > el.clientWidth + 1);
      assert(!truncated, `${width}px homepage (${path}) keeps full update date visible without truncation`);
      if (width === 330) {
        await p.getByRole('button', { name: 'Random sky', exact: true }).tap();
        await p.waitForFunction(() => document.querySelector('.sky-controls-primary button')?.textContent?.includes('Fudan sky'));
      }
      report.checks.push({ case: `${width}px homepage footer (${path}) date unclipped` });
    } finally { await c.close(); }
  }

  // 22. Cold first hold survives asynchronous light-pollution tile arrival
  {
    const browserName = page.context().browser().browserType().name();
    const context = await page.context().browser().newContext({
      viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true,
    });
    const p = await context.newPage();
    p.on('pageerror', error => report.errors.push(error.message));
    let releaseTile;
    const gate = new Promise(resolve => { releaseTile = resolve; });
    try {
      await p.route('**/light-pollution/tiles/**', async route => {
        const tile = await route.fetch();
        await gate;
        await route.fulfill({ response: tile });
      });
      await p.goto(`${baseUrl}/stars-above/?skydebug=1&skyUtc=2026-11-18T14:00:00Z`,
        { waitUntil: 'domcontentloaded' });
      await p.waitForFunction(() => window.__sky?.lightPollution.source === 'fallback');
      const button = p.locator('.sky-time-button');
      const box = await button.boundingBox();
      let touch = null;
      if (browserName === 'chromium') {
        touch = await context.newCDPSession(p);
        await touch.send('Input.dispatchTouchEvent', {
          type: 'touchStart', touchPoints: [{ x: box.x + box.width / 2, y: box.y + box.height / 2 }],
        });
      } else {
        await p.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await p.mouse.down();
      }
      await p.waitForFunction(() => document.querySelector('.look-up-sky').hasAttribute('data-time-holding'));
      const response = p.waitForResponse(r => r.url().includes('/light-pollution/tiles/'));
      releaseTile();
      await response;
      await p.waitForFunction(() => Date.parse(document.querySelector('footer time').dateTime) >= Date.parse('2026-11-18T14:02:00Z'));
      assert(await button.getAttribute('aria-pressed') === 'true', 'the first hold remains held after the pollution tile arrives');
      if (touch) {
        await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      } else {
        await p.mouse.up();
      }
      await p.waitForFunction(() => window.__sky?.lightPollution.source === 'viirs');
      assert(await p.locator('.look-up-sky').getAttribute('data-trails-active') !== null, 'releasing the first hold retains its exposure');
      report.checks.push({ case: 'cold first hold across city pollution tile arrival', browserName });
    } finally {
      releaseTile();
      await context.close();
    }
  }

  // 23. Drag-then-star-click guidance + legacy explore migration + sky achievements (Polaris, 3 constellations) with unlit campfire
  {
    const { c, p } = await open();
    try {
      await advance(p, 1200);
      // Desktop trail button screen-reader label uses Click rather than Tap.
      const trailAria = await p.locator('.sky-time-button').getAttribute('aria-label');
      assert(trailAria && trailAria.includes('Click at night') && !trailAria.includes('Tap at night'),
        `desktop Star trails aria-label uses Click: ${trailAria}`);
      // Drag slightly; drag alone teaches dragging and shortens explore hint to "Click a bright star."
      await p.mouse.move(640, 260);
      await p.mouse.down();
      await p.mouse.move(600, 260, { steps: 6 });
      await p.mouse.up();
      await advance(p, 250);
      assert(await p.evaluate(() =>
        localStorage.getItem('stars-above-learned-drag') === '1' &&
        !localStorage.getItem('stars-above-learned-pin') &&
        !localStorage.getItem('stars-above-learned-explore')),
        'dragging marks drag learned without writing pin or legacy explore key');
      assert((await text(p)).includes('Click a bright star.'), `after drag, explore hint shortens to star click: ${(await text(p)).join(' | ')}`);
      const noteAria = await p.locator('.sky-discovery-hint[data-hint-kind="explore"] button').getAttribute('aria-label');
      assert(noteAria === 'Click a bright star. Dismiss hint', `explore hint aria-label has single period: ${noteAria}`);

      // Pin Polaris directly without lighting the campfire -> unlocks The Star That Stayed + toast + clears explore hint
      const polarisBtn = p.getByRole('button', { name: /Polaris/ });
      assert(await polarisBtn.count() === 1, 'Polaris focus button is available in northern night sky');
      await polarisBtn.focus();
      await p.keyboard.press('Enter');
      await advance(p, 250);
      assert(await p.evaluate(() =>
        localStorage.getItem('stars-above-learned-pin') === '1' &&
        !localStorage.getItem('stars-above-learned-explore')),
        'pinning Polaris writes pin key without writing legacy explore key');
      assert(!(await text(p)).includes('Click a bright star.'), 'explore hint clears once a star is pinned');
      assert(await p.evaluate(() => Boolean(JSON.parse(localStorage.getItem('stars-above-achievements-v1') || 'null')?.unlocked?.['the-star-that-stayed'])),
        'pinning Polaris unlocks The Star That Stayed even with unlit campfire');
      assert((await p.locator('.campfire-notification-name').innerText()).includes('The Star That Stayed'),
        'The Star That Stayed displays a toast when campfire is unlit');

      // Pin two more bright stars from different constellations -> unlocks Drawing in Starlight
      const targets = await p.evaluate(() => {
        const stars = window.__sky?.interactiveStars ?? [];
        const picked = [];
        for (const entry of stars) {
          if (entry.star.hip === 11767) continue;
          if (picked.length < 6) picked.push(entry.name.english);
        }
        return picked;
      });
      for (const starName of targets) {
        const unlockedNow = await p.evaluate(() => Boolean(JSON.parse(localStorage.getItem('stars-above-achievements-v1') || 'null')?.unlocked?.['drawing-in-starlight']));
        if (unlockedNow) break;
        const btn = p.getByRole('button', { name: new RegExp(starName) }).first();
        if (await btn.count()) {
          await btn.focus();
          await p.keyboard.press('Enter');
          await advance(p, 120);
        }
      }
      assert(await p.evaluate(() => Boolean(JSON.parse(localStorage.getItem('stars-above-achievements-v1') || 'null')?.unlocked?.['drawing-in-starlight'])),
        'pinning three distinct constellations unlocks Drawing in Starlight');
      report.checks.push({ case: 'drag-then-star-click hint + Polaris & 3-constellation sky achievements' });
    } finally { await c.close(); }
  }

  // 23b. Minimal legacy-only storage (exclusively stars-above-learned-explore=1) preserves drag without hiding star-pinning hint
  {
    const { c, p } = await open({
      storage: {
        'stars-above-learned-explore': '1',
      },
    });
    try {
      await advance(p, 1200);
      assert((await text(p)).includes('Click a bright star.'),
        `legacy-only explore=1 still shows shortened star-pinning hint: ${(await text(p)).join(' | ')}`);
      // Verify CampfireLog empty state, HINT caption, and 3px inset accent bar on locked selected row
      await p.locator('.campfire-log-trigger').click();
      await advance(p, 200);
      const emptyCopy = await p.locator('.campfire-log-selection').innerText();
      assert(emptyCopy.includes('choose a hidden discovery for a hint') && !emptyCopy.toLowerCase().includes('quiet'),
        `CampfireLog empty state uses clean copy: ${emptyCopy}`);
      const fourthLocked = p.locator('.campfire-discovery-locked').nth(3);
      await fourthLocked.click();
      await p.mouse.move(10, 10);
      await p.waitForTimeout(260);
      const hintCopy = await p.locator('.campfire-log-selection').innerText();
      assert(hintCopy.includes('HINT') && hintCopy.includes('Polaris') && !hintCopy.includes('QUIET') && !hintCopy.includes('???'),
        `CampfireLog locked selection shows crisp HINT without redundant ???: ${hintCopy}`);
      const readCleanSelection = (el, isUnlocked) => {
        const s = getComputedStyle(el);
        const textTarget = isUnlocked ? el.querySelector('.campfire-discovery-name') : el;
        const ts = getComputedStyle(textTarget);
        const icon = isUnlocked ? el.querySelector('.achievement-icon') : null;
        const probe = document.createElement('div');
        probe.style.color = '#e4b976';
        document.body.appendChild(probe);
        const accentRgb = getComputedStyle(probe).color;
        probe.remove();
        const transparent = s.backgroundColor === 'rgba(0, 0, 0, 0)' || s.backgroundColor === 'transparent';
        const noStripe = s.boxShadow === 'none' && s.borderLeftWidth === '0px';
        const underlined = ts.textDecorationLine.includes('underline');
        const accentUsed = isUnlocked ? (icon && getComputedStyle(icon).color === accentRgb) : (s.color === accentRgb);
        return {
          pressed: el.getAttribute('aria-pressed'),
          boxShadow: s.boxShadow,
          bg: s.backgroundColor,
          fontWeight: s.fontWeight,
          decoration: ts.textDecorationLine,
          accentUsed,
          matches: el.getAttribute('aria-pressed') === 'true' && transparent && noStripe && s.fontWeight === '500' && underlined && Boolean(accentUsed),
        };
      };
      const lockedStyle = await fourthLocked.evaluate(el => ({
        pressed: el.getAttribute('aria-pressed'),
        boxShadow: getComputedStyle(el).boxShadow,
        bg: getComputedStyle(el).backgroundColor,
        fontWeight: getComputedStyle(el).fontWeight,
        decoration: getComputedStyle(el).textDecorationLine,
        color: getComputedStyle(el).color,
      }));
      const lockedAccent = await fourthLocked.evaluate(readCleanSelection, false);
      assert(lockedAccent.matches,
        `selected locked CampfireLog row uses zero-block underlined typography with accent tint: ${JSON.stringify({ lockedStyle, lockedAccent })}`);
      await p.keyboard.press('Escape');
      await advance(p, 200);
      const polarisBtn = p.getByRole('button', { name: /Polaris/ });
      await polarisBtn.focus();
      await p.keyboard.press('Enter');
      await advance(p, 250);
      assert(await p.evaluate(() => localStorage.getItem('stars-above-learned-pin') === '1'), 'pinning stores pin key');
      // Verify zero-block underlined typography and accent icon on unlocked selected row (with pointer away)
      await p.locator('.campfire-log-trigger').click();
      await p.mouse.move(10, 10);
      await p.waitForTimeout(260);
      const unlockedRow = p.locator('.campfire-discovery').first();
      const unlockedStyle = await unlockedRow.evaluate(readCleanSelection, true);
      assert(unlockedStyle.matches,
        `selected unlocked CampfireLog row uses zero-block underlined typography with accent icon: ${JSON.stringify(unlockedStyle)}`);
      assert(await p.locator('.campfire-log-footer').count() === 0, 'completion footer stays hidden below 15/15');
      await p.keyboard.press('Escape');
      await advance(p, 200);
      await p.reload();
      await p.waitForSelector('.look-up-sky');
      await advance(p, 1200);
      assert(!(await text(p)).includes('Click a bright star.'), 'reloading after pinning suppresses star-pinning hint');
      report.checks.push({ case: 'legacy learned-explore=1 preserves star-pinning guidance until pinned' });
    } finally { await c.close(); }
  }

  // 24. Reduced-motion dawn crossing (Enter, Space, click), winter grazing dawn, 6-hour polar fallback, and mobile touch labels
  for (const inputKind of ['Enter', 'Space', 'click']) {
    // 21:45 UTC = 05:45 CST in Shanghai (pre-dawn, geometric sunAltitude < -6°; +1h static trail crosses civil dawn at ~06:27 CST)
    const { c, p } = await open({ utc: '2026-01-15T21:45:00Z', reduced: true });
    try {
      await advance(p, 1200);
      const btn = p.locator('.sky-time-button');
      if (inputKind === 'click') await btn.click();
      else await btn.press(inputKind);
      await advance(p, 300);
      assert(await p.evaluate(() => Boolean(JSON.parse(localStorage.getItem('stars-above-achievements-v1') || 'null')?.unlocked?.['until-the-stars-fade'])),
        `reduced-motion ${inputKind} crossing civil dawn unlocks Until the Stars Fade`);
      report.checks.push({ case: `reduced-motion dawn crossing via ${inputKind} unlocks Until the Stars Fade` });
    } finally { await c.close(); }
  }
  {
    // Real winter grazing noon peak at 72.560472N, 0E on Dec 21, 2026 in reduced motion (1-hour exposure).
    const { c, p } = await open({
      path: '/stars-above/?skydebug=1&lat=72.560472&lon=0&skyUtc=2026-12-21T11%3A27%3A33Z',
      utc: '2026-12-21T11:27:33Z',
      reduced: true,
      skipSkyWait: true,
    });
    try {
      await p.waitForSelector('.sky-time-button');
      await advance(p, 1200);
      await p.locator('.sky-time-button').click();
      await advance(p, 300);
      assert(await p.evaluate(() => Boolean(JSON.parse(localStorage.getItem('stars-above-achievements-v1') || 'null')?.unlocked?.['until-the-stars-fade'])),
        'reduced-motion 1h exposure detects winter grazing noon dawn peak');
      report.checks.push({ case: 'reduced-motion detects winter grazing noon peak' });
    } finally { await c.close(); }
  }
  {
    // True mid-winter polar night at 80N, 0E on Dec 21, 2026: 5 clicks stay locked, 6th click unlocks via 6-hour fallback.
    const { c, p } = await open({
      path: '/stars-above/?skydebug=1&lat=80&lon=0&skyUtc=2026-12-21T12%3A00%3A00Z',
      utc: '2026-12-21T12:00:00Z',
      reduced: true,
      skipSkyWait: true,
    });
    try {
      await p.waitForSelector('.sky-time-button');
      await advance(p, 1200);
      const btn = p.locator('.sky-time-button');
      for (let i = 0; i < 5; i += 1) {
        await btn.click();
        await advance(p, 150);
      }
      assert(await p.evaluate(() => !JSON.parse(localStorage.getItem('stars-above-achievements-v1') || 'null')?.unlocked?.['until-the-stars-fade']),
        '5 hours in polar night does not yet trigger 6-hour fallback');
      await btn.click();
      await advance(p, 250);
      assert(await p.evaluate(() => Boolean(JSON.parse(localStorage.getItem('stars-above-achievements-v1') || 'null')?.unlocked?.['until-the-stars-fade'])),
        '6th hour in polar night unlocks Until the Stars Fade via fallback');
      report.checks.push({ case: 'polar night 6-hour reduced-motion fallback unlocks on 6th hour' });
    } finally { await c.close(); }
  }
  {
    const { c, p } = await open({ mobile: true, width: 390 });
    try {
      await advance(p, 1400);
      const mobileTrailAria = await p.locator('.sky-time-button').getAttribute('aria-label');
      assert(mobileTrailAria && mobileTrailAria.includes('Tap at night'),
        `mobile Star trails aria-label uses Tap: ${mobileTrailAria}`);
      // Drag far left so campfire exits view on mobile -> Tap a bright star. surfaces cleanly
      await p.mouse.move(320, 260);
      await p.mouse.down();
      await p.mouse.move(40, 260, { steps: 10 });
      await p.mouse.up();
      await advance(p, 300);
      await p.evaluate(() => {
        localStorage.setItem('stars-above-learned-trails', '1');
      });
      await p.locator('.sky-discovery-hint[data-hint-kind="trails"] button').click().catch(() => {});
      await advance(p, 250);
      assert((await text(p)).includes('Tap a bright star.'), `mobile after dragging away from campfire shows Tap a bright star.: ${(await text(p)).join(' | ')}`);
      report.checks.push({ case: 'mobile drag-away surfaces Tap a bright star.' });
    } finally { await c.close(); }
  }

  // 25. 15/15 completion footer + 100-year astronomical meteor shower (animated + reduced-motion static + 2126)
  {
    const allIds = [
      'a-taste-of-the-stars',
      'make-a-wish-at-the-marshmallowids',
      'four-skies-one-campfire',
      'the-star-that-stayed',
      'until-the-stars-fade',
      'drawing-in-starlight',
      'cosmic-roaster',
      'still-hungry',
      'phd-in-marshmallows',
      'the-answer-was-marshmallows',
      '64-bit-sugar-rush',
      'three-quarters-still-here',
      '88-constellations-one-campfire',
      'just-one-more',
      'at-the-end-of-the-universe',
    ];
    const unlockedAll = Object.fromEntries(allIds.map(id => [id, '2027-01-02T00:00:00.000Z']));
    const fullRecord = JSON.stringify({ version: 1, unlocked: unlockedAll, recentId: 'at-the-end-of-the-universe' });

    const { c, p } = await open({
      path: '/stars-above/?skydebug=1&skyUtc=2126-01-02T12%3A00%3A00Z',
      utc: '2126-01-02T12:00:00Z',
      storage: { 'stars-above-achievements-v1': fullRecord },
    });
    try {
      await advance(p, 400);
      await p.locator('.campfire-log-trigger').click();
      await advance(p, 250);
      const footerText = await p.locator('.campfire-log-footer').innerText();
      assert(footerText.includes('All 15 found. I owe you a real marshmallow.'),
        `15/15 footer shows approved completion note: ${footerText}`);
      assert(footerText.includes('Watch a meteor shower') && footerText.includes('Quadrantids,') && !footerText.includes('·'),
        `15/15 footer previews upcoming 2126 Quadrantids shower cleanly without middle-dot: ${footerText}`);

      await p.locator('.campfire-log-shower-action').click();
      await advance(p, 900);
      await p.waitForTimeout(240);
      assert(await p.locator('.campfire-log').count() === 0, 'starting meteor shower closes Campfire Log');
      assert(await p.locator('.look-up-sky[data-shower-active]').count() === 1, 'look-up-sky marks data-shower-active');
      const bgOpacity = await p.locator('[data-meteor-background]').evaluate(el => getComputedStyle(el).opacity);
      assert(bgOpacity === '0', `decorative MeteorBackground hides during active shower: ${bgOpacity}`);
      const statusInfo = await p.locator('.sky-shower-status').evaluate(el => ({
        text: el.textContent || '',
        name: el.querySelector('.sky-shower-name')?.textContent || '',
        meta: el.querySelector('.sky-shower-meta')?.textContent || '',
      }));
      assert(statusInfo.name === 'Quadrantids' && (statusInfo.meta === '300×' || statusInfo.meta === '600×') && !statusInfo.text.includes('·'),
        `shower HUD displays separate name & speed spans without middle-dot: ${JSON.stringify(statusInfo)}`);
      const urlAfterStart = p.url();
      assert(urlAfterStart.includes('skyUtc=2126-01-0'), `URL jumps to 2126 Quadrantids window: ${urlAfterStart}`);
      assert((await text(p)).length === 0, 'discovery hints stay suppressed during shower');
      await advance(p, 1200);
      const sampleShowerCanvas = () => p.locator('.look-up-shower').evaluate(canvas => {
        const ctx = canvas.getContext('2d');
        const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
        let lit = 0, sumX = 0, sumY = 0;
        const w = canvas.width;
        for (let i = 3; i < data.length; i += 4) {
          if (data[i] > 10) {
            const idx = (i - 3) >> 2;
            lit += 1;
            sumX += idx % w;
            sumY += Math.floor(idx / w);
          }
        }
        return { lit, cx: lit ? Math.round(sumX / lit) : 0, cy: lit ? Math.round(sumY / lit) : 0 };
      });
      const frameA = await sampleShowerCanvas();
      await advance(p, 600);
      const frameB = await sampleShowerCanvas();
      assert(frameA.lit > 40 && frameB.lit > 40 && (frameA.lit !== frameB.lit || frameA.cx !== frameB.cx || frameA.cy !== frameB.cy),
        `shower overlay canvas animates live streaks & radiant: ${JSON.stringify({ frameA, frameB })}`);

      // Coordinated Escape stacking: with location details + Campfire Log both open during shower,
      // 1st Escape closes ONLY Campfire Log, 2nd Escape closes ONLY location details (shower keeps playing).
      await p.locator('.stars-above-place').click();
      await advance(p, 120);
      await p.locator('.campfire-log-trigger').click();
      await advance(p, 200);
      assert(await p.locator('.stars-above-location-sheet').isVisible() && await p.locator('.campfire-log').isVisible(),
        'both location details and Campfire Log open cleanly during shower');
      await p.keyboard.press('Escape');
      await advance(p, 200);
      await p.waitForTimeout(260);
      await advance(p, 200);
      const afterFirstEscape = {
        triggerExpanded: await p.locator('.campfire-log-trigger').getAttribute('aria-expanded'),
        logClosedOrFaded: (await p.locator('.campfire-log').count()) === 0 ||
          Number(await p.locator('.campfire-log').evaluate(el => getComputedStyle(el).opacity)) === 0,
        sheetVisible: await p.locator('.stars-above-location-sheet').isVisible(),
      };
      assert(afterFirstEscape.triggerExpanded === 'false' && afterFirstEscape.logClosedOrFaded && afterFirstEscape.sheetVisible,
        `1st Escape closes ONLY Campfire Log while keeping location details open: ${JSON.stringify(afterFirstEscape)}`);
      await p.keyboard.press('Escape');
      await advance(p, 150);
      assert(!(await p.locator('.stars-above-location-sheet').isVisible()), '2nd Escape closes location details');
      assert(await p.locator('.look-up-sky[data-shower-active]').count() === 1, '2nd Escape keeps meteor shower active');

      // Next shower button advances cleanly from 2126 Quadrantids -> 2126 Lyrids
      await p.locator('.sky-shower-next').click();
      await advance(p, 900);
      const nextStatus = await p.locator('.sky-shower-status').innerText();
      assert(nextStatus.includes('Lyrids'), `Next shower advances to Lyrids: ${nextStatus}`);

      // Natural settlement while dragging preserves pointer capture, settles to composite, commits URL on release,
      // and supports Next from settlement -> Done -> Back to live.
      const skyBox = await p.locator('.look-up-sky').boundingBox();
      const dragX = skyBox.x + skyBox.width * 0.5;
      const dragY = skyBox.y + skyBox.height * 0.45;
      await advance(p, 11_000);
      await p.mouse.move(dragX, dragY);
      await p.mouse.down();
      await p.mouse.move(dragX + 60, dragY - 25, { steps: 4 });
      await advance(p, 200);
      assert(await p.locator('.look-up-sky[data-view-dragging]').count() === 1, 'active drag engaged before settlement');
      // Advance across natural settlement while pointer remains down
      for (let step = 0; step < 6; step += 1) await advance(p, 1500);
      assert(await p.locator('.look-up-sky[data-view-dragging]').count() === 1, 'natural settlement preserves active drag without dropping pointer');
      const settledMeta = (await p.locator('.sky-shower-meta').innerText()).trim();
      const settledMatch = settledMeta.match(/^(\d+)\s+meteors?$/);
      assert(settledMatch && Number(settledMatch[1]) > 0, `settled HUD reports positive visible meteor count: ${settledMeta}`);
      assert((await p.locator('.sky-shower-stop').innerText()).trim() === 'Done', 'settled button switches to Done');
      // Continue moving pointer after settlement to verify drag stays alive
      await p.mouse.move(dragX + 140, dragY - 50, { steps: 4 });
      await advance(p, 120);
      const urlBeforeRelease = await p.evaluate(() => new URL(location.href).searchParams.get('skyUtc'));
      await p.mouse.up();
      await advance(p, 250);
      const urlAfterRelease = await p.evaluate(() => new URL(location.href).searchParams.get('skyUtc'));
      assert(urlAfterRelease && urlAfterRelease !== urlBeforeRelease,
        `releasing drag after settlement commits final shower skyUtc (${urlBeforeRelease} -> ${urlAfterRelease})`);
      // Next from settled state launches next annual shower (Eta Aquariids / SDA)
      await p.locator('.sky-shower-next').click();
      await advance(p, 900);
      const afterSettledNext = (await p.locator('.sky-shower-name').innerText()).trim();
      assert(afterSettledNext !== 'Lyrids', `Next from settled composite advances to next shower: ${afterSettledNext}`);
      // Second Escape (with details closed) stops shower and shows Back to live
      await p.keyboard.press('Escape');
      await advance(p, 250);
      assert(await p.locator('.look-up-sky[data-shower-active]').count() === 0, 'Escape stops meteor shower cleanly');
      assert(await p.locator('.sky-time-return').isVisible(), 'Back to live button appears after stopping shower');
      await p.locator('.sky-time-return').click();
      await advance(p, 250);
      assert(await p.evaluate(() => !new URL(location.href).searchParams.has('skyUtc')), 'Back to live clears skyUtc cleanly');
      report.checks.push({ case: '15/15 shower: 2126 QUA->LYR tour, Escape precedence, drag across settlement, Next from settled & Back to live' });
    } finally { await c.close(); }

    // Mobile 375x667 Southern Delta Aquariids (longest name, South-facing): zero HUD overlap during playback & settlement, real Stop/Done clicks
    {
      const { c: cMob, p: pMob } = await open({
        path: '/stars-above/?skydebug=1&skyUtc=2026-07-01T12%3A00%3A00Z',
        utc: '2026-07-01T12:00:00Z',
        mobile: true,
        width: 375,
        height: 667,
        storage: { 'stars-above-achievements-v1': fullRecord },
      });
      try {
        await advance(pMob, 400);
        await pMob.locator('.campfire-log-trigger').click();
        await advance(pMob, 250);
        await pMob.locator('.campfire-log-shower-action').click();
        await advance(pMob, 1000);
        const checkMobileHud = async (phase) => {
          const geom = await pMob.evaluate(() => {
            const left = document.querySelector('.sky-shower-controls')?.getBoundingClientRect();
            const actions = document.querySelector('.sky-shower-actions')?.getBoundingClientRect();
            const right = document.querySelector('.sky-view-controls')?.getBoundingClientRect();
            const stopBtn = document.querySelector('.sky-shower-stop');
            const nextBtn = document.querySelector('.sky-shower-next');
            const hitCheck = (el) => {
              if (!el) return false;
              const r = el.getBoundingClientRect();
              const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
              return Boolean(hit && (hit === el || el.contains(hit)));
            };
            return {
              left: left ? { x: left.x, y: left.y, width: left.width, height: left.height } : null,
              actions: actions ? { x: actions.x, y: actions.y, width: actions.width, height: actions.height } : null,
              right: right ? { x: right.x, y: right.y, width: right.width, height: right.height } : null,
              stopHit: hitCheck(stopBtn),
              nextHit: hitCheck(nextBtn),
              overflow: document.documentElement.scrollWidth > window.innerWidth,
            };
          });
          assert(disjoint(geom.left, geom.right) && disjoint(geom.actions, geom.right) && geom.stopHit && geom.nextHit && !geom.overflow,
            `375px SDA ${phase} HUD has zero overlap and unobstructed hit targets: ${JSON.stringify(geom)}`);
        };
        await checkMobileHud('playback');
        // Advance through full 12s exposure + train decay to settled state
        for (let step = 0; step < 12; step += 1) await advance(pMob, 1500);
        assert((await pMob.locator('.sky-shower-stop').innerText()).trim() === 'Done', '375px SDA reaches settled Done state');
        await checkMobileHud('settled');
        await pMob.locator('.sky-shower-stop').click();
        await advance(pMob, 250);
        assert(await pMob.locator('.look-up-sky[data-shower-active]').count() === 0, 'real click on 375px settled Done exits shower cleanly');
        report.checks.push({ case: '375px mobile SDA HUD disjoint & unobstructed Stop/Done in playback and settlement' });

        // Immediately face away (North) before meteors spawn, settle, then turn South toward the SDA radiant
        await pMob.locator('.campfire-log-trigger').click();
        await advance(pMob, 200);
        await pMob.locator('.campfire-log-shower-action').click();
        await pMob.waitForTimeout(240);
        for (let k = 0; k < 4; k += 1) {
          const aria = (await pMob.locator('.sky-direction-trigger').getAttribute('aria-label')) || '';
          if (aria.startsWith('Facing North,')) break;
          await pMob.locator('.sky-direction-trigger').click();
          await advance(pMob, 80);
        }
        // Cancel the auto-pan so camera stays on North throughout playback
        await pMob.locator('.sky-direction-trigger').click();
        await advance(pMob, 60);
        for (let k = 0; k < 4; k += 1) {
          const aria = (await pMob.locator('.sky-direction-trigger').getAttribute('aria-label')) || '';
          if (aria.startsWith('Facing North,')) break;
          await pMob.locator('.sky-direction-trigger').click();
          await advance(pMob, 60);
        }
        for (let step = 0; step < 12; step += 1) await advance(pMob, 1500);
        const awayCount = Number(((await pMob.locator('.sky-shower-meta').innerText()).trim().match(/^(\d+)/) || [0, 0])[1]);
        // Turn South where the SDA radiant & stacked traces live
        for (let k = 0; k < 4; k += 1) {
          const aria = (await pMob.locator('.sky-direction-trigger').getAttribute('aria-label')) || '';
          if (aria.startsWith('Facing South,')) break;
          await pMob.locator('.sky-direction-trigger').click();
          await advance(pMob, 100);
        }
        const exploredCount = Number(((await pMob.locator('.sky-shower-meta').innerText()).trim().match(/^(\d+)/) || [0, 0])[1]);
        assert(exploredCount > awayCount,
          `settled meteor count updates live when exploring newly revealed traces (${awayCount} -> ${exploredCount})`);
        report.checks.push({ case: 'settled meteor count updates live as newly visible traces enter view' });
      } finally { await cMob.close(); }
    }

    // Animated Random sky during playback commits exact verified astronomical-night instant & preserves across reload
    {
      const { c: cAnimRand, p: pAnimRand } = await open({
        path: '/stars-above/?skydebug=1&skyUtc=2026-04-01T12%3A00%3A00Z',
        utc: '2026-04-01T12:00:00Z',
        storage: { 'stars-above-achievements-v1': fullRecord },
      });
      try {
        await advance(pAnimRand, 400);
        await pAnimRand.locator('.campfire-log-trigger').click();
        await advance(pAnimRand, 200);
        await pAnimRand.locator('.campfire-log-shower-action').click();
        await pAnimRand.waitForTimeout(240);
        await advance(pAnimRand, 4500);
        const preClickMinuteIso = await pAnimRand.locator('.stars-above-clock time').getAttribute('datetime');
        await pAnimRand.getByRole('button', { name: /Random sky/ }).click();
        await advance(pAnimRand, 500);
        const stateAfter = await pAnimRand.evaluate(() => ({
          showerActive: document.querySelector('.look-up-sky')?.hasAttribute('data-shower-active'),
          skyUtc: new URL(location.href).searchParams.get('skyUtc'),
          sunAlt: window.__sky?.snapshot?.sunAltitude ?? null,
          snapshotIso: window.__sky?.snapshot?.date ? new Date(window.__sky.snapshot.date).toISOString() : null,
          clockText: (document.querySelector('.stars-above-clock')?.textContent || '').trim(),
        }));
        const deltaFromPreClickMs = preClickMinuteIso && stateAfter.skyUtc
          ? Math.abs(Date.parse(stateAfter.skyUtc) - Date.parse(preClickMinuteIso))
          : Infinity;
        assert(!stateAfter.showerActive && stateAfter.skyUtc && stateAfter.sunAlt !== null && stateAfter.sunAlt <= -18 && deltaFromPreClickMs <= 120_000,
          `animated Random sky picks true astronomical night (<= -18 deg) matching pre-click clock: ${JSON.stringify({ preClickMinuteIso, deltaFromPreClickMs, stateAfter })}`);
        assert(stateAfter.snapshotIso === stateAfter.skyUtc,
          `rendered snapshot matches committed URL skyUtc exactly: ${JSON.stringify(stateAfter)}`);
        await pAnimRand.reload();
        await pAnimRand.waitForSelector('.look-up-sky');
        await advance(pAnimRand, 450);
        const stateReloaded = await pAnimRand.evaluate(() => ({
          skyUtc: new URL(location.href).searchParams.get('skyUtc'),
          sunAlt: window.__sky?.snapshot?.sunAltitude ?? null,
          clockText: (document.querySelector('.stars-above-clock')?.textContent || '').trim(),
        }));
        assert(stateReloaded.skyUtc === stateAfter.skyUtc && stateReloaded.clockText === stateAfter.clockText &&
          stateReloaded.sunAlt !== null && stateReloaded.sunAlt <= -18,
          `reload after animated Random sky preserves exact skyUtc, clock & astronomical night: ${JSON.stringify({ stateAfter, stateReloaded })}`);
        report.checks.push({ case: 'animated Random sky during shower commits exact pre-click astronomical night instant across reload' });
      } finally { await cAnimRand.close(); }
    }

    // Mid-playback reduced-motion toggle and visibilitychange stop animated shower cleanly
    {
      const { c: cMid, p: pMid } = await open({
        path: '/stars-above/?skydebug=1&skyUtc=2027-01-02T12%3A00%3A00Z',
        utc: '2027-01-02T12:00:00Z',
        storage: { 'stars-above-achievements-v1': fullRecord },
      });
      try {
        await advance(pMid, 400);
        await pMid.locator('.campfire-log-trigger').click();
        await advance(pMid, 200);
        await pMid.locator('.campfire-log-shower-action').click();
        await advance(pMid, 1200);
        await pMid.emulateMedia({ reducedMotion: 'reduce' });
        await advance(pMid, 200);
        assert(await pMid.locator('.look-up-sky[data-shower-active]').count() === 0, 'mid-playback reduced-motion change stops animated shower');

        // Re-enable motion, start shower again, and simulate tab hidden (visibilitychange)
        await pMid.emulateMedia({ reducedMotion: 'no-preference' });
        await advance(pMid, 150);
        await pMid.locator('.campfire-log-trigger').click();
        await advance(pMid, 200);
        await pMid.locator('.campfire-log-shower-action').click();
        await advance(pMid, 1200);
        await pMid.evaluate(() => {
          Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
          document.dispatchEvent(new Event('visibilitychange'));
        });
        await advance(pMid, 200);
        assert(await pMid.locator('.look-up-sky[data-shower-active]').count() === 0, 'tab hide (visibilitychange) stops animated shower');
        report.checks.push({ case: 'mid-playback reduced-motion and visibilitychange cleanly stop animated shower' });
      } finally { await cMid.close(); }
    }

    // Light-theme CampfireLog zero-block selection styling & dark-gold accent tint
    {
      const { c: cLight, p: pLight } = await open({
        theme: 'light',
        storage: { 'stars-above-achievements-v1': JSON.stringify({ version: 1, unlocked: { 'the-star-that-stayed': '2027-01-02T00:00:00.000Z' }, recentId: 'the-star-that-stayed' }) },
      });
      try {
        await advance(pLight, 400);
        await pLight.locator('.campfire-log-trigger').click();
        await pLight.mouse.move(10, 10);
        await pLight.waitForTimeout(260);
        const lightCheck = await pLight.evaluate(() => {
          const checkRow = (el, isUnlocked) => {
            const s = getComputedStyle(el);
            const textEl = isUnlocked ? el.querySelector('.campfire-discovery-name') : el;
            const ts = getComputedStyle(textEl);
            const icon = isUnlocked ? el.querySelector('.achievement-icon') : null;
            const transparent = s.backgroundColor === 'rgba(0, 0, 0, 0)' || s.backgroundColor === 'transparent';
            const noStripe = s.boxShadow === 'none' && s.borderLeftWidth === '0px';
            const underlined = ts.textDecorationLine.includes('underline');
            const accentColor = isUnlocked ? getComputedStyle(icon).color : s.color;
            return { transparent, noStripe, underlined, accentColor, weight: s.fontWeight };
          };
          const unlocked = checkRow(document.querySelector('.campfire-discovery'), true);
          const lockedBtn = document.querySelector('.campfire-discovery-locked');
          lockedBtn.click();
          return { unlocked, lockedClicked: true };
        });
        await pLight.waitForTimeout(260);
        const lightLocked = await pLight.locator('.campfire-discovery-locked').first().evaluate(el => {
          const s = getComputedStyle(el);
          return {
            pressed: el.getAttribute('aria-pressed'),
            transparent: s.backgroundColor === 'rgba(0, 0, 0, 0)' || s.backgroundColor === 'transparent',
            noStripe: s.boxShadow === 'none' && s.borderLeftWidth === '0px',
            underlined: s.textDecorationLine.includes('underline'),
            color: s.color,
          };
        });
        assert(lightCheck.unlocked.transparent && lightCheck.unlocked.noStripe && lightCheck.unlocked.underlined &&
          lightCheck.unlocked.accentColor === 'rgb(140, 102, 56)' &&
          lightLocked.pressed === 'true' && lightLocked.transparent && lightLocked.noStripe && lightLocked.underlined &&
          lightLocked.color === 'rgb(140, 102, 56)',
          `light-theme CampfireLog keeps zero-block underlined selection with high-contrast #8c6638 accent: ${JSON.stringify({ lightCheck, lightLocked })}`);
        report.checks.push({ case: 'light-theme CampfireLog zero-block selection & #8c6638 accent contrast' });
      } finally { await cLight.close(); }

      // Light-theme settled Perseids composite & constellation contrast on #fefffe
      const { c: cLightShower, p: pLightShower } = await open({
        theme: 'light',
        path: '/stars-above/?skydebug=1&skyUtc=2027-08-05T12%3A00%3A00Z&bortle=1',
        utc: '2027-08-05T12:00:00Z',
        skipSkyWait: true,
        storage: { 'stars-above-achievements-v1': fullRecord },
      });
      try {
        await pLightShower.waitForFunction(() => window.__sky?.lightPollution.bortleApprox === 1);
        await pLightShower.waitForTimeout(400);
        await pLightShower.clock.pauseAt(new Date(await pLightShower.evaluate(() => Date.now() + 100)));
        await advance(pLightShower, 400);
        await pLightShower.locator('.campfire-log-trigger').click();
        await advance(pLightShower, 200);
        await pLightShower.locator('.campfire-log-shower-action').click();
        await pLightShower.waitForTimeout(240);
        for (let step = 0; step < 12; step += 1) await advance(pLightShower, 1500);
        const lightMetrics = await pLightShower.locator('.look-up-shower').evaluate(canvas => {
          const d = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
          const lin = c => { const s = c / 255; return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4); };
          const bgL = 0.2126 * lin(254) + 0.7152 * lin(255) + 0.0722 * lin(254);
          let highContrastPx = 0, maxContrast = 1;
          for (let i = 0; i < d.length; i += 4) {
            const a = d[i + 3] / 255;
            if (a < 0.25) continue;
            const r = d[i] * a + 254 * (1 - a);
            const g = d[i + 1] * a + 255 * (1 - a);
            const b = d[i + 2] * a + 254 * (1 - a);
            const L = 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
            const cr = (bgL + 0.05) / (L + 0.05);
            if (cr > maxContrast) maxContrast = cr;
            if (cr >= 2.5) highContrastPx += 1;
          }
          return { highContrastPx, maxContrast: Number(maxContrast.toFixed(2)) };
        });
        assert(lightMetrics.highContrastPx >= 400 && lightMetrics.maxContrast >= 3.0,
          `light-theme settled composite renders crisp >= 3:1 traces on #fefffe: ${JSON.stringify(lightMetrics)}`);
        report.checks.push({ case: 'light-theme settled Perseids composite & constellation contrast on #fefffe', lightMetrics });
      } finally { await cLightShower.close(); }
    }

    // 14 -> 15 unlock triggers gentle 5-meteor celebration burst, deferred during Star Trails hold, silent on 15/15 hydration
    {
      const fourteenIds = allIds.filter(id => id !== 'the-star-that-stayed');
      const fourteenRecord = JSON.stringify({
        version: 1,
        unlocked: Object.fromEntries(fourteenIds.map(id => [id, '2027-01-02T00:00:00.000Z'])),
        recentId: 'at-the-end-of-the-universe',
      });
      // (a) Silent on initial 15/15 hydration
      const { c: cHyd, p: pHyd } = await open({ storage: { 'stars-above-achievements-v1': fullRecord } });
      try {
        await advance(pHyd, 900);
        const hydLit = await pHyd.locator('.look-up-shower').evaluate(canvas => {
          const d = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
          let lit = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 5) lit += 1;
          return lit;
        });
        assert(hydLit === 0, `initial 15/15 hydration stays silent without burst: ${hydLit} px`);
      } finally { await cHyd.close(); }

      // (b) Live 14 -> 15 transition by pinning Polaris triggers 5-meteor celebration burst
      const { c: cBurst, p: pBurst } = await open({ storage: { 'stars-above-achievements-v1': fourteenRecord } });
      try {
        await advance(pBurst, 500);
        const polaris = pBurst.getByRole('button', { name: /Polaris/ });
        await polaris.focus();
        await pBurst.keyboard.press('Enter');
        await advance(pBurst, 900);
        const burstLit = await pBurst.locator('.look-up-shower').evaluate(canvas => {
          const d = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
          let lit = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 5) lit += 1;
          return lit;
        });
        assert(burstLit > 20, `14->15 transition triggers visible celebration meteor burst: ${burstLit} px`);
      } finally { await cBurst.close(); }

      // (c) Unlocking 15th achievement while actively holding Star Trails defers burst until release
      const fourteenNoDawn = JSON.stringify({
        version: 1,
        unlocked: Object.fromEntries(allIds.filter(id => id !== 'until-the-stars-fade').map(id => [id, '2027-01-02T00:00:00.000Z'])),
        recentId: 'at-the-end-of-the-universe',
      });
      const { c: cDef, p: pDef } = await open({
        utc: '2026-01-15T21:45:00Z',
        storage: { 'stars-above-achievements-v1': fourteenNoDawn },
      });
      try {
        await advance(pDef, 500);
        const btnBox = await pDef.locator('.sky-time-button').boundingBox();
        await pDef.mouse.move(btnBox.x + btnBox.width / 2, btnBox.y + btnBox.height / 2);
        await pDef.mouse.down();
        await advance(pDef, 5000);
        const whileHolding = await pDef.evaluate(() => {
          const rec = JSON.parse(localStorage.getItem('stars-above-achievements-v1') || 'null');
          const canvas = document.querySelector('.look-up-shower');
          const d = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
          let lit = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 5) lit += 1;
          return { unlocked: Boolean(rec?.unlocked?.['until-the-stars-fade']), lit };
        });
        assert(whileHolding.unlocked && whileHolding.lit === 0,
          `15th unlock during active Star Trails hold defers celebration burst: ${JSON.stringify(whileHolding)}`);
        await pDef.mouse.up();
        await advance(pDef, 900);
        const afterReleaseLit = await pDef.locator('.look-up-shower').evaluate(canvas => {
          const d = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
          let lit = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 5) lit += 1;
          return lit;
        });
        assert(afterReleaseLit > 20, `deferred 14->15 celebration burst plays after Star Trails release: ${afterReleaseLit} px`);
        report.checks.push({ case: '14->15 celebration burst: immediate on unlock, deferred during trails hold, silent on hydration' });
      } finally { await cDef.close(); }
    }

    // Reduced-motion static radiant chart mode
    const { c: cRed, p: pRed } = await open({
      path: '/stars-above/?skydebug=1&skyUtc=2027-01-02T12%3A00%3A00Z',
      utc: '2027-01-02T12:00:00Z',
      reduced: true,
      storage: { 'stars-above-achievements-v1': fullRecord },
    });
    try {
      await advance(pRed, 400);
      await pRed.locator('.campfire-log-trigger').click();
      await advance(pRed, 200);
      await pRed.locator('.campfire-log-shower-action').click();
      await advance(pRed, 300);
      const redStatus = await pRed.locator('.sky-shower-status').innerText();
      assert(redStatus.trim() === 'Quadrantids', `reduced-motion HUD omits speed multiplier: ${redStatus}`);
      const redStopText = (await pRed.locator('.sky-shower-stop').innerText()).trim();
      assert(redStopText === 'Done', `reduced-motion button says Done: ${redStopText}`);
      const staticPaintedPixels = await pRed.locator('.look-up-shower').evaluate(canvas => {
        const ctx = canvas.getContext('2d');
        const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
        let lit = 0;
        for (let i = 3; i < data.length; i += 4) if (data[i] > 10) lit += 1;
        return lit;
      });
      assert(staticPaintedPixels > 80, `reduced-motion shower canvas paints static radiant streaks: ${staticPaintedPixels} lit px`);
      await pRed.locator('.sky-shower-stop').click();
      await advance(pRed, 200);
      assert(await pRed.locator('.look-up-sky[data-shower-active]').count() === 0, 'Done exits reduced-motion shower cleanly');
      report.checks.push({ case: 'reduced-motion 15/15 shower renders static radiant chart with Done control' });
    } finally { await cRed.close(); }

    // Random sky during static shower preserves elapsed midpoint time across reload
    const { c: cRand, p: pRand } = await open({
      path: '/stars-above/?skydebug=1&skyUtc=2026-07-01T12%3A00%3A00Z',
      utc: '2026-07-01T12:00:00Z',
      reduced: true,
      storage: { 'stars-above-achievements-v1': fullRecord },
    });
    try {
      await advance(pRand, 400);
      await pRand.locator('.campfire-log-trigger').click();
      await advance(pRand, 200);
      await pRand.locator('.campfire-log-shower-action').click();
      await advance(pRand, 300);
      const getSkyUtc = () => pRand.evaluate(() => new URL(location.href).searchParams.get('skyUtc'));
      const expectedMidIso = '2026-07-31T18:00:00.000Z';
      const urlDuringStatic = await getSkyUtc();
      assert(urlDuringStatic === expectedMidIso,
        `static shower writes exact SDA midpoint skyUtc to URL: ${urlDuringStatic}`);
      await pRand.getByRole('button', { name: /Random sky/ }).click();
      await advance(pRand, 400);
      const clockBeforeReload = (await pRand.locator('.stars-above-clock').innerText()).trim();
      const urlAfterRandom = await getSkyUtc();
      assert(urlAfterRandom === expectedMidIso,
        `Random sky keeps static shower midpoint time on URL: ${expectedMidIso} vs ${urlAfterRandom}`);
      await pRand.reload();
      await pRand.waitForSelector('.look-up-sky');
      await advance(pRand, 350);
      const clockAfterReload = (await pRand.locator('.stars-above-clock').innerText()).trim();
      const clockDateTime = await pRand.locator('.stars-above-clock time').getAttribute('datetime');
      assert((await getSkyUtc()) === expectedMidIso && clockAfterReload === clockBeforeReload && clockDateTime === expectedMidIso,
        `reloading after Random sky preserves exact midpoint clock (${clockBeforeReload} vs ${clockAfterReload}, datetime=${clockDateTime})`);
      report.checks.push({ case: 'Random sky during static shower preserves midpoint time and clock across reload' });
    } finally { await cRand.close(); }

    // Compact skyHeight (~540px at 900x693) switches CampfireLog to whole-panel scroll so footer never clips
    const { c: cCompact, p: pCompact } = await open({
      width: 900,
      height: 693,
      storage: { 'stars-above-achievements-v1': fullRecord },
    });
    try {
      await advance(pCompact, 400);
      await pCompact.locator('.campfire-log-trigger').click();
      await advance(pCompact, 250);
      const compactInfo = await pCompact.locator('.campfire-log').evaluate(el => {
        const footer = el.querySelector('.campfire-log-footer');
        const list = el.querySelector('.campfire-discoveries');
        const cs = getComputedStyle(el);
        el.scrollTop = el.scrollHeight;
        const panelRect = el.getBoundingClientRect();
        const footerRect = footer ? footer.getBoundingClientRect() : null;
        return {
          compact: el.getAttribute('data-compact'),
          overflowY: cs.overflowY,
          listHeight: list ? list.getBoundingClientRect().height : 0,
          footerHeight: footerRect ? footerRect.height : 0,
          footerVisibleAfterScroll: Boolean(footerRect && footerRect.top >= panelRect.top - 1 && footerRect.bottom <= panelRect.bottom + 1),
        };
      });
      assert(compactInfo.compact === 'true' && compactInfo.overflowY === 'auto' &&
        compactInfo.listHeight > 100 && compactInfo.footerHeight > 50 && compactInfo.footerVisibleAfterScroll,
        `compact 540px sky viewport uses whole-panel scroll with full reachable footer: ${JSON.stringify(compactInfo)}`);
      report.checks.push({ case: 'compact 540px skyHeight uses whole-panel scrolling with reachable completion footer' });
    } finally { await cCompact.close(); }
  }

  return report;
}
