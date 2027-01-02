const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');

require.extensions['.ts'] = (module, filename) => {
  const { outputText } = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
    fileName: filename,
  });
  module._compile(outputText, filename);
};

const {
  MAJOR_METEOR_SHOWERS,
  SHOWER_MIN_EXPECTED_DARK,
  sunLongitudeJ2000,
  findShowerPeaksInWindow,
  radiantHorizontalAt,
  selectNextAnnualShower,
  selectNextMeteorShower,
  formatShowerPreviewLabel,
  observedShowerCount,
  generateMeteorShowerSchedule,
  createStaticRadiantChart,
  createCompletionCelebrationBurst,
  isRadiantFramedForPlayback,
} = require('../src/lib/sky/meteor-shower.ts');
const { DARK_SKY_DESTINATIONS } = require('../src/lib/sky/destinations.ts');
const { CONSTELLATIONS } = require('../src/lib/sky/constellations.ts');
const { createLookUpCamera } = require('../src/lib/sky/look-up.ts');
const { projectSkyDirection } = require('../src/lib/sky/projection.ts');
const { cameraAtOffset } = require('../src/lib/sky/star-trails.ts');
const { coRotateDirection, computeRadiantLabelPosition, drawMeteorShowerFrame } = require('../src/lib/sky/meteor-shower-renderer.ts');

const WORLD_CITIES_AND_POLES = [
  ['Beijing', 39.9042, 116.4074],
  ['Shanghai', 31.2989, 121.5035],
  ['Hong Kong', 22.3193, 114.1694],
  ['Tokyo', 35.6762, 139.6503],
  ['Singapore', 1.3521, 103.8198],
  ['Sydney', -33.8688, 151.2093],
  ['Auckland', -36.8485, 174.7633],
  ['Vienna', 48.2082, 16.3738],
  ['Paris', 48.8566, 2.3522],
  ['London', 51.5072, -0.1276],
  ['Moscow', 55.7558, 37.6173],
  ['Reykjavik', 64.1466, -21.9426],
  ['Cairo', 30.0444, 31.2357],
  ['Cape Town', -33.9249, 18.4241],
  ['Los Angeles', 34.0522, -118.2437],
  ['New York', 40.7128, -74.0060],
  ['Sao Paulo', -23.5505, -46.6333],
  ['Ushuaia', -54.8019, -68.3030],
  ['Svalbard', 78.2232, 15.6267],
  ['North Pole', 90.0, 0.0],
  ['McMurdo', -77.8419, 166.6863],
  ['South Pole', -90.0, 0.0],
];

function circDiff(a, b) {
  return ((a - b) % 360 + 540) % 360 - 180;
}

function dot(a, b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function cross(a, b) {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

function norm(v) {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
}

function degBetween(a, b) {
  return (Math.acos(Math.max(-1, Math.min(1, dot(a, b)))) * 180) / Math.PI;
}

function slerpDir(a, b, t) {
  return norm([
    a[0] + (b[0] - a[0]) * t,
    a[1] + (b[1] - a[1]) * t,
    a[2] + (b[2] - a[2]) * t,
  ]);
}

test('J2000 solar longitude peak solver holds < 1e-4 deg accuracy across 100 years (2026-2126, incl. non-leap 2100)', () => {
  const sampleYears = [2026, 2028, 2050, 2076, 2099, 2100, 2101, 2126];
  for (const year of sampleYears) {
    for (const shower of MAJOR_METEOR_SHOWERS) {
      const jan1 = Date.UTC(year, 0, 1, 0, 0, 0);
      const peaks = findShowerPeaksInWindow(shower, jan1);
      assert.ok(peaks.length >= 1, `expected at least one peak for ${shower.id} in ${year}`);
      for (const peakMs of peaks) {
        const err = Math.abs(circDiff(sunLongitudeJ2000(new Date(peakMs)), shower.peakSolarLonJ2000));
        assert.ok(err < 1e-4, `${shower.id} ${year} solar lon residual ${err} deg`);
      }
      // Near-peak timing: starting 1h before, at, and 36h after peak must still return valid future windows
      for (const offsetHours of [-36, -1, 0, 1, 36]) {
        const nearPeaks = findShowerPeaksInWindow(shower, peaks[0] + offsetHours * 3_600_000);
        assert.ok(nearPeaks.length >= 1, `${shower.id} ${year} offset ${offsetHours}h`);
      }
    }
  }
});

test('100-year global coverage: 22 major cities & poles strictly pass darkness, flux, and desktop/mobile framing (2026-2126)', () => {
  const years = [2026, 2028, 2039, 2051, 2064, 2076, 2088, 2100, 2113, 2126];
  const dates = [[0, 2], [2, 20], [5, 21], [7, 12], [8, 22], [11, 14]];
  let total = 0;

  for (const year of years) {
    for (const [m, d] of dates) {
      const fromDate = new Date(Date.UTC(year, m, d, 12, 0, 0));
      for (const [name, latitude, longitude] of WORLD_CITIES_AND_POLES) {
        const obs = { latitude, longitude };
        const plan = selectNextMeteorShower(obs, fromDate);
        total += 1;
        assert.equal(plan.pass, 'strict', `${name} ${year}-${m + 1}-${d} fell back to ${plan.pass}`);
        assert.ok(plan.maxSunAltitude <= -12, `${name} ${year} sunAlt ${plan.maxSunAltitude}`);
        assert.ok(plan.minRadiantAltitude >= 15, `${name} ${year} radiantAlt ${plan.minRadiantAltitude}`);
        assert.ok(plan.expectedDarkCount >= SHOWER_MIN_EXPECTED_DARK, `${name} ${year} expDark ${plan.expectedDarkCount}`);
        assert.ok(plan.startMs >= fromDate.getTime(), `${name} ${year} startMs before fromDate`);

        const desktopCam = createLookUpCamera(1440, 900, plan.cameraView);
        const mobileCam = createLookUpCamera(375, 667, plan.cameraView);
        assert.ok(isRadiantFramedForPlayback(plan, obs, desktopCam), `${name} ${year} desktop framing`);
        assert.ok(isRadiantFramedForPlayback(plan, obs, mobileCam), `${name} ${year} mobile portrait framing`);
      }
    }
  }
  assert.equal(total, 1320);
});

test('100-year coverage for all 15 curated dark-sky destinations across every season (2026-2126)', () => {
  const years = [2026, 2046, 2076, 2100, 2126];
  const months = [0, 2, 4, 6, 8, 10];
  let total = 0;

  for (const year of years) {
    for (const month of months) {
      const fromDate = new Date(Date.UTC(year, month, 1, 12, 0, 0));
      for (const site of DARK_SKY_DESTINATIONS) {
        const plan = selectNextMeteorShower(site, fromDate);
        total += 1;
        assert.equal(plan.pass, 'strict', `${site.id} ${year}-${month + 1} pass=${plan.pass}`);
        assert.ok(plan.expectedDarkCount >= SHOWER_MIN_EXPECTED_DARK);
        const mobileCam = createLookUpCamera(375, 667, plan.cameraView);
        assert.ok(isRadiantFramedForPlayback(plan, site, mobileCam), `${site.id} ${year}-${month + 1} mobile framing`);
      }
    }
  }
  assert.equal(total, 450);
});

test('100-year uniform random global coordinates x random dates (2026-2126) strictly pass with zero framing failures', () => {
  let seed = 21260102;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4_294_967_296;
  };
  const startMs = Date.UTC(2026, 0, 1);
  const endMs = Date.UTC(2126, 11, 31);

  for (let i = 0; i < 120; i += 1) {
    const latitude = (Math.asin(2 * rand() - 1) * 180) / Math.PI;
    const longitude = rand() * 360 - 180;
    const obs = { latitude, longitude };
    for (let j = 0; j < 3; j += 1) {
      const fromDate = new Date(Math.floor(startMs + rand() * (endMs - startMs)));
      const plan = selectNextMeteorShower(obs, fromDate);
      assert.equal(plan.pass, 'strict', `rand ${latitude.toFixed(1)},${longitude.toFixed(1)} ${fromDate.toISOString()} pass=${plan.pass}`);
      assert.ok(plan.expectedDarkCount >= SHOWER_MIN_EXPECTED_DARK);
      assert.ok(plan.minRadiantAltitude >= 15);
      assert.ok(isRadiantFramedForPlayback(plan, obs, createLookUpCamera(375, 667, plan.cameraView)));
    }
  }
});

test('South Pole SDA precession stays strictly >= 15 deg through 2126 and year-end 2126-12-31 wraps cleanly', () => {
  const southPole = { latitude: -90, longitude: 0 };
  for (const year of [2026, 2051, 2076, 2100, 2126]) {
    const plan = selectNextMeteorShower(southPole, new Date(Date.UTC(year, 0, 2, 12)));
    assert.equal(plan.shower.id, 'SDA');
    assert.equal(plan.pass, 'strict');
    assert.ok(plan.minRadiantAltitude >= 15.3, `South Pole ${year} SDA alt=${plan.minRadiantAltitude}`);
    assert.ok(plan.maxSunAltitude <= -16, `South Pole ${year} sunAlt=${plan.maxSunAltitude}`);
  }
  const sydneyEnd = selectNextMeteorShower({ latitude: -33.8688, longitude: 151.2093 }, new Date('2126-12-31T23:00:00Z'));
  assert.equal(sydneyEnd.pass, 'strict');
  assert.equal(new Date(sydneyEnd.startMs).getUTCFullYear(), 2127);
});

test('meteor schedule radiates strictly outward from live radiant and scales honestly with light pollution', () => {
  const shanghai = { latitude: 31.2989, longitude: 121.5035 };
  const plan = selectNextMeteorShower(shanghai, new Date('2027-08-05T12:00:00Z'));
  assert.equal(plan.shower.id, 'PER');

  // Light-pollution calibration: monotonic and capped above Lm = 6.8
  const cityRate = observedShowerCount(plan, 4.0);
  const darkRate = observedShowerCount(plan, 6.5);
  const bortle1Rate = observedShowerCount(plan, 7.6);
  const cappedRate = observedShowerCount(plan, 6.8);
  assert.ok(darkRate > cityRate * 3, `dark (${darkRate}) should clearly exceed city (${cityRate})`);
  assert.equal(bortle1Rate, cappedRate, 'Bortle 1 Lm=7.6 is capped at 6.8');

  const citySchedule = generateMeteorShowerSchedule(plan, shanghai, 4.0, createLookUpCamera(1440, 900, plan.cameraView), 42);
  const darkSchedule = generateMeteorShowerSchedule(plan, shanghai, 6.5, createLookUpCamera(1440, 900, plan.cameraView), 42);
  const cityShower = citySchedule.filter(m => m.kind === 'shower');
  const darkShower = darkSchedule.filter(m => m.kind === 'shower');

  assert.ok(cityShower.length >= 14, 'city viewers still receive a lively conditioned minimum shower');
  assert.ok(darkShower.length > cityShower.length, 'dark sky displays more meteors than bright city');
  assert.ok(darkShower.length <= 141, 'schedule capped against excessive clutter (including climax bolide)');
  assert.ok(darkSchedule[0].spawnSec <= 0.7, 'first meteor appears promptly');
  const bolides = darkShower.filter(m => m.bolide);
  assert.equal(bolides.length, 1, 'schedule choreographs one climax bolide');
  assert.ok(bolides[0].trainDurationSec >= 3 && bolides[0].fragments?.length === 3, 'bolide includes persistent train & fragments');

  // Every shower meteor must start closer to the radiant than its end point (radially outward)
  for (const m of darkShower) {
    const tMs = plan.startMs + (m.spawnSec / plan.playbackSec) * plan.spanMs;
    const rad = radiantHorizontalAt(plan.shower, new Date(tMs), shanghai).direction;
    const startAngle = Math.acos(Math.max(-1, Math.min(1, dot(rad, m.startDir))));
    const endAngle = Math.acos(Math.max(-1, Math.min(1, dot(rad, m.endDir))));
    assert.ok(endAngle > startAngle, `meteor ${m.id} must travel radially away from radiant`);
    assert.ok(m.startDir[2] > 0.02 && m.endDir[2] > 0.02, `meteor ${m.id} stays above horizon`);
    assert.ok(m.durationSec >= 0.4 && m.durationSec <= 2.2, `meteor ${m.id} natural visual duration`);
  }

  // Exact midpoint sample (INTERVAL_SAMPLES = 6) + narrow landscape camera (812x222) visible guarantee + zero inward seeds
  const sdaPlan = selectNextMeteorShower(shanghai, new Date('2026-07-01T12:00:00Z'));
  assert.equal(sdaPlan.shower.id, 'SDA');
  assert.equal(sdaPlan.playbackSpeed, 600);
  const exactMid = radiantHorizontalAt(sdaPlan.shower, new Date(sdaPlan.startMs + sdaPlan.spanMs * 0.5), shanghai).direction;
  const midErrDeg = (Math.acos(Math.max(-1, Math.min(1, dot(exactMid, sdaPlan.midpointRadiant.direction)))) * 180) / Math.PI;
  assert.ok(midErrDeg < 1e-6, `midpoint radiant must match exact 50% playback instant, got ${midErrDeg} deg`);

  const narrowCam = createLookUpCamera(812, 222, sdaPlan.cameraView);
  for (const seed of [0, 68, 476, 1088, 3430, 9999]) {
    const sched = generateMeteorShowerSchedule(sdaPlan, shanghai, 4.0, narrowCam, seed);
    const showerOnly = sched.filter(m => m.kind === 'shower');
    assert.ok(showerOnly.length >= 12, `seed ${seed} generates at least 12 shower meteors`);
    // Verify renderer actually draws every guaranteed shower meteor on 812x222 landscape
    let renderedDistinct = 0;
    for (const m of showerOnly) {
      let strokes = 0;
      const mockCtx = new Proxy(
        {
          createLinearGradient: () => { strokes += 1; return { addColorStop() {} }; },
          createRadialGradient: () => ({ addColorStop() {} }),
          measureText: () => ({ width: 120 }),
        },
        { get: (t, k) => t[k] || (() => {}) },
      );
      drawMeteorShowerFrame(mockCtx, {
        camera: narrowCam,
        isDark: true,
        meteors: [m],
        elapsedSec: m.spawnSec + m.durationSec * 0.5,
        radiant: null,
      });
      if (strokes > 0) renderedDistinct += 1;
      const tMs = sdaPlan.startMs + (m.spawnSec / sdaPlan.playbackSec) * sdaPlan.spanMs;
      const rad = radiantHorizontalAt(sdaPlan.shower, new Date(tMs), shanghai).direction;
      const startAngle = Math.acos(Math.max(-1, Math.min(1, dot(rad, m.startDir))));
      const endAngle = Math.acos(Math.max(-1, Math.min(1, dot(rad, m.endDir))));
      assert.ok(endAngle > startAngle, `seed ${seed} meteor ${m.id} moves outward from radiant`);
    }
    assert.ok(renderedDistinct >= 12, `seed ${seed} on 812x222 landscape actually rendered ${renderedDistinct}/12 shower streaks`);
  }

  // Static reduced-motion chart radiates strictly from exact midpoint radiant
  const staticChart = createStaticRadiantChart(sdaPlan, narrowCam);
  assert.ok(staticChart.length >= 8, 'static radiant chart produces visible radial streaks');
  for (const m of staticChart) {
    const startAngle = Math.acos(Math.max(-1, Math.min(1, dot(sdaPlan.midpointRadiant.direction, m.startDir))));
    const endAngle = Math.acos(Math.max(-1, Math.min(1, dot(sdaPlan.midpointRadiant.direction, m.endDir))));
    assert.ok(endAngle > startAngle, `static streak ${m.id} radiates outward from exact midpoint radiant`);
  }
});

test('every shower maps to a valid namesake constellation, IMO populationIndex is accurate, equatorial co-rotation locks great-circle convergence, and Next shower cycles cleanly', () => {
  const constellationIds = new Set(CONSTELLATIONS.map(c => c.id));
  for (const s of MAJOR_METEOR_SHOWERS) {
    assert.ok(constellationIds.has(s.constellationId), `missing constellation ${s.constellationId} for ${s.id}`);
  }
  const perseids = MAJOR_METEOR_SHOWERS.find(s => s.id === 'PER');
  assert.equal(perseids.populationIndex, 2.2, 'Perseids populationIndex matches IMO 2026 Table 5 (2.2)');
  const quadrantids = MAJOR_METEOR_SHOWERS.find(s => s.id === 'QUA');
  assert.equal(quadrantids.constellationId, 'Boo', 'Quadrantids maps to modern orientation constellation Bootes');

  // Verify coRotateDirection keeps stacked great-circle plane locked to the live radiant 2h later (< 0.5 deg),
  // AND that unrotated (0) and reversed (-deltaMs) both fail by > 10 deg.
  const shanghai = { latitude: 31.2989, longitude: 121.5035 };
  const sda = selectNextMeteorShower(shanghai, new Date('2026-07-01T12:00:00Z'));
  const sched = generateMeteorShowerSchedule(sda, shanghai, 6.5, createLookUpCamera(1440, 900, sda.cameraView), 7);
  const early = sched.find(m => m.kind === 'shower' && m.spawnSec < 1.0);
  assert.ok(early, 'expected an opening shower meteor');
  const endMs = sda.startMs + sda.spanMs;
  const endRad = radiantHorizontalAt(sda.shower, new Date(endMs), shanghai).direction;
  const deltaMs = (sda.playbackSec - early.spawnSec) * sda.playbackSpeed * 1000;

  const greatCircleMissDeg = (sDir, eDir, target) => {
    const planeNormal = norm(cross(sDir, eDir));
    return Math.abs(90 - degBetween(planeNormal, target));
  };
  const rotStart = coRotateDirection(early.startDir, shanghai.latitude, deltaMs);
  const rotEnd = coRotateDirection(early.endDir, shanghai.latitude, deltaMs);
  assert.ok(degBetween(endRad, rotEnd) > degBetween(endRad, rotStart), 'co-rotated trace points outward from live radiant');
  const correctMiss = greatCircleMissDeg(rotStart, rotEnd, endRad);
  assert.ok(correctMiss < 0.5, `co-rotated great-circle convergence error ${correctMiss.toFixed(4)} deg exceeds 0.5 deg`);

  const unrotatedMiss = greatCircleMissDeg(early.startDir, early.endDir, endRad);
  const revStart = coRotateDirection(early.startDir, shanghai.latitude, -deltaMs);
  const revEnd = coRotateDirection(early.endDir, shanghai.latitude, -deltaMs);
  const reversedMiss = greatCircleMissDeg(revStart, revEnd, endRad);
  assert.ok(unrotatedMiss > 10 || Math.abs(degBetween(endRad, early.startDir) - degBetween(endRad, rotStart)) > 10,
    `unrotated regression must deviate by > 10 deg (miss=${unrotatedMiss.toFixed(2)} deg)`);
  assert.ok(reversedMiss > 10 || Math.abs(degBetween(endRad, revStart) - degBetween(endRad, rotStart)) > 10,
    `reversed co-rotation regression must deviate by > 10 deg (miss=${reversedMiss.toFixed(2)} deg)`);

  // Verify coRotateDirection matches cameraAtOffset projection across N/S hemispheres, equator, and both poles
  for (const lat of [90, 48.2, 0, -33.87, -90]) {
    const cam0 = createLookUpCamera(1280, 720, { azimuth: 165, altitude: 42 });
    const testDir = norm([0.32, -0.58, 0.74]);
    const shifted = coRotateDirection(testDir, lat, 5_400_000);
    const pViaDir = projectSkyDirection(shifted, cam0);
    const pViaCam = projectSkyDirection(testDir, cameraAtOffset(cam0, lat, 5_400_000));
    assert.ok(pViaDir && pViaCam, `projection defined at lat ${lat}`);
    const errPx = Math.hypot(pViaDir.x - pViaCam.x, pViaDir.y - pViaCam.y);
    assert.ok(errPx < 1e-6, `coRotateDirection vs cameraAtOffset mismatch at lat ${lat}: ${errPx} px`);
  }

  // Verify selectNextAnnualShower advances smoothly through distinct showers in Shanghai and next-year SDA at South Pole
  const tour = [];
  let cur = selectNextMeteorShower(shanghai, new Date('2027-01-02T12:00:00Z'));
  for (let i = 0; i < 6; i += 1) {
    tour.push(cur.shower.id);
    const next = selectNextAnnualShower(shanghai, cur);
    assert.ok(next.startMs > cur.startMs + 2 * 86_400_000, `tour step ${i} moves forward cleanly`);
    assert.notEqual(next.shower.id, cur.shower.id, `Shanghai tour step ${i} advances to a different shower`);
    cur = next;
  }
  assert.equal(tour[0], 'QUA');
  assert.equal(tour[1], 'LYR');

  const sp1 = selectNextMeteorShower({ latitude: -90, longitude: 0 }, new Date('2027-01-02T12:00:00Z'));
  const sp2 = selectNextAnnualShower({ latitude: -90, longitude: 0 }, sp1);
  assert.equal(sp1.shower.id, 'SDA');
  assert.equal(sp2.shower.id, 'SDA');
  assert.equal(new Date(sp2.startMs).getUTCFullYear(), 2028);
});

test('climax bolide keeps flare & fragments inside 375x667 portrait viewport across 100 seeds (incl. seed 2) and persistent train never precedes meteor head', () => {
  const shanghai = { latitude: 31.2989, longitude: 121.5035 };
  const sda = selectNextMeteorShower(shanghai, new Date('2026-07-01T12:00:00Z'));
  const portraitCam = createLookUpCamera(375, 667, sda.cameraView);

  for (let seed = 0; seed < 100; seed += 1) {
    const sched = generateMeteorShowerSchedule(sda, shanghai, 4.0, portraitCam, seed);
    const bolide = sched.find(m => m.bolide);
    assert.ok(bolide, `seed ${seed} must schedule a climax bolide`);

    for (const u of [0.55, 0.72, 0.88]) {
      const headT = 1 - Math.pow(1 - u, 1.45);
      const localElapsed = bolide.spawnSec + bolide.durationSec * u;
      const skySec = Math.min(sda.playbackSec, localElapsed);
      const deltaMs = Math.max(0, skySec - bolide.spawnSec) * sda.playbackSpeed * 1000;
      const rotStart = coRotateDirection(bolide.startDir, shanghai.latitude, deltaMs);
      const rotEnd = coRotateDirection(bolide.endDir, shanghai.latitude, deltaMs);
      const headDir = slerpDir(rotStart, rotEnd, headT);
      const pt = projectSkyDirection(headDir, portraitCam);
      assert.ok(
        pt && pt.x >= 0 && pt.x <= portraitCam.width && pt.y >= 0 && pt.y <= portraitCam.height,
        `seed ${seed} bolide at u=${u} escaped 375x667 viewport: ${JSON.stringify(pt)}`,
      );
    }
  }

  // Production render check on seed 2: verify atmospheric flash, fragments, onMeteorDrawn, and clamped persistent train
  const sched2 = generateMeteorShowerSchedule(sda, shanghai, 4.0, portraitCam, 2);
  const bolide2 = sched2.find(m => m.bolide);
  let fillRects = 0;
  let arcs = 0;
  const drawnIds = new Set();
  const makeSpyCtx = (onGradient) => new Proxy(
    {
      fillRect: () => { fillRects += 1; },
      arc: () => { arcs += 1; },
      createLinearGradient: (...args) => {
        onGradient?.(args);
        return { addColorStop() {} };
      },
      createRadialGradient: () => ({ addColorStop() {} }),
      measureText: () => ({ width: 100 }),
    },
    { get: (t, k) => t[k] || (() => {}) },
  );

  // Peak flare (u = 0.54): triggers atmospheric scatter fillRect
  drawMeteorShowerFrame(makeSpyCtx(), {
    camera: portraitCam,
    isDark: true,
    meteors: [bolide2],
    elapsedSec: bolide2.spawnSec + bolide2.durationSec * 0.54,
    radiant: null,
    latitudeDeg: shanghai.latitude,
    playbackSpeed: sda.playbackSpeed,
    skyElapsedSec: Math.min(sda.playbackSec, bolide2.spawnSec + bolide2.durationSec * 0.54),
    onMeteorDrawn: id => drawnIds.add(id),
  });
  assert.ok(fillRects >= 1 && drawnIds.has(bolide2.id), 'climax bolide renders atmospheric flash and fires onMeteorDrawn');

  // Terminal fragmentation (u = 0.85): draws head halo + head + 3 fragments (> 3 arcs)
  arcs = 0;
  drawMeteorShowerFrame(makeSpyCtx(), {
    camera: portraitCam,
    isDark: true,
    meteors: [bolide2],
    elapsedSec: bolide2.spawnSec + bolide2.durationSec * 0.85,
    radiant: null,
    latitudeDeg: shanghai.latitude,
    playbackSpeed: sda.playbackSpeed,
    skyElapsedSec: Math.min(sda.playbackSec, bolide2.spawnSec + bolide2.durationSec * 0.85),
  });
  assert.ok(arcs >= 4, `climax bolide renders visible terminal fragments at u=0.85 (arcs=${arcs})`);

  // Persistent train AND composite clamping during flight (u = 0.48 and u = 0.80 with stackComposite: true):
  // neither persistent train nor stacked composite trace may extend ahead of the live meteor head.
  for (const uFlight of [0.48, 0.80]) {
    const elapsedFlight = bolide2.spawnSec + bolide2.durationSec * uFlight;
    const skyFlight = Math.min(sda.playbackSec, elapsedFlight);
    const deltaFlightMs = Math.max(0, skyFlight - bolide2.spawnSec) * sda.playbackSpeed * 1000;
    const rs = coRotateDirection(bolide2.startDir, shanghai.latitude, deltaFlightMs);
    const re = coRotateDirection(bolide2.endDir, shanghai.latitude, deltaFlightMs);
    const headT = 1 - Math.pow(1 - uFlight, 1.45);
    const pOrigin = projectSkyDirection(rs, portraitCam);
    const pHead = projectSkyDirection(slerpDir(rs, re, headT), portraitCam);
    const maxDistFromOrigin = Math.hypot(pHead.x - pOrigin.x, pHead.y - pOrigin.y);
    const pTrainStart = projectSkyDirection(slerpDir(rs, re, 0.22), portraitCam);
    const maxDistFromTrainStart = Math.hypot(pHead.x - pTrainStart.x, pHead.y - pTrainStart.y);

    const gradCoords = [];
    drawMeteorShowerFrame(makeSpyCtx(args => gradCoords.push(args)), {
      camera: portraitCam,
      isDark: true,
      meteors: [bolide2],
      elapsedSec: elapsedFlight,
      radiant: null,
      latitudeDeg: shanghai.latitude,
      playbackSpeed: sda.playbackSpeed,
      skyElapsedSec: skyFlight,
      stackComposite: true,
    });
    const minGradients = uFlight >= 0.72 ? 5 : 4;
    assert.ok(gradCoords.length >= minGradients, `expected >= ${minGradients} composite/train/streak gradients at u=${uFlight} (got ${gradCoords.length})`);
    for (let i = 0; i < gradCoords.length; i += 1) {
      const [x0, y0, x1, y1] = gradCoords[i];
      const distFromOrigin = Math.hypot(x1 - pOrigin.x, y1 - pOrigin.y);
      assert.ok(
        distFromOrigin <= maxDistFromOrigin + 1.5,
        `u=${uFlight} gradient ${i} endpoint (${distFromOrigin.toFixed(1)}px from start) extended past live meteor head (${maxDistFromOrigin.toFixed(1)}px)`,
      );
      if (Math.hypot(x0 - pTrainStart.x, y0 - pTrainStart.y) < 2) {
        const trainSpan = Math.hypot(x1 - x0, y1 - y0);
        assert.ok(
          trainSpan <= maxDistFromTrainStart + 1.5,
          `u=${uFlight} persistent train (${trainSpan.toFixed(1)}px) extended past live head (${maxDistFromTrainStart.toFixed(1)}px)`,
        );
      }
    }
  }
});

test('radiant label never overlaps its ±10px reticle or clips viewport edges, including longest name at 375px x=176.8', () => {
  const longestWidth = 170.5; // measured width of "Southern Delta Aquariids radiant"
  for (const [vw, vh] of [[320, 568], [375, 667], [1280, 820]]) {
    const sampleXs = [16, 40, 120, 176.8, vw * 0.5, vw - 120, vw - 40, vw - 16];
    const sampleYs = [16, 30, 60, vh * 0.5, vh - 40, vh - 16];
    for (const x of sampleXs) {
      for (const y of sampleYs) {
        const pos = computeRadiantLabelPosition({ x, y }, longestWidth, vw, vh);
        const lx1 = pos.x;
        const lx2 = pos.x + longestWidth;
        const ly1 = pos.y - 10;
        const ly2 = pos.y + 3;
        assert.ok(lx1 >= 14 - 0.1 && lx2 <= vw - 14 + 0.1, `label X [${lx1}, ${lx2}] clipped on ${vw}x${vh} for pt=(${x},${y})`);
        assert.ok(ly1 >= 10 && ly2 <= vh - 14, `label Y [${ly1}, ${ly2}] clipped on ${vw}x${vh} for pt=(${x},${y})`);
        const horizOverlap = lx1 < x + 10 && lx2 > x - 10;
        const vertOverlap = ly1 < y + 10 && ly2 > y - 10;
        assert.ok(!(horizOverlap && vertOverlap), `label [${lx1},${ly1},${lx2},${ly2}] overlapped ±10px reticle at (${x},${y}) on ${vw}x${vh}`);
      }
    }
  }
});

test('15th-unlock celebration burst spawns 5 in-frame meteors even at low campfire viewing angles', () => {
  for (const [w, h, alt] of [[1440, 900, 18], [375, 667, 22], [1440, 900, 65]]) {
    const cam = createLookUpCamera(w, h, { azimuth: 0, altitude: alt });
    const burst = createCompletionCelebrationBurst(cam, () => 0.45);
    assert.equal(burst.length, 5, `expected 5 burst meteors for ${w}x${h}@${alt}deg`);
    for (const m of burst) {
      assert.ok(m.startDir[2] > 0.04 && m.endDir[2] > 0.02);
    }
  }
});

test('formatShowerPreviewLabel omits same year, includes cross-year, uses comma without middle-dot, and aligns static midpoint date with timezone', () => {
  const plan = { shower: MAJOR_METEOR_SHOWERS[0], startMs: Date.UTC(2028, 0, 4, 4, 0, 0) };
  assert.equal(formatShowerPreviewLabel(plan, new Date('2028-01-01T12:00:00Z'), 'UTC'), 'Quadrantids, Jan 4');
  assert.equal(formatShowerPreviewLabel(plan, new Date('2027-12-28T12:00:00Z'), 'UTC'), 'Quadrantids, Jan 4, 2028');
  // Midpoint date crossing midnight in local timezone (e.g. Asia/Dhaka UTC+6):
  const sda = selectNextMeteorShower({ latitude: 31.2989, longitude: 121.5035 }, new Date('2026-07-01T12:00:00Z'));
  const midMs = sda.startMs + sda.spanMs / 2;
  const expectedDay = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Dhaka', month: 'short', day: 'numeric' }).format(new Date(midMs));
  assert.equal(
    formatShowerPreviewLabel({ shower: sda.shower, startMs: midMs }, new Date('2026-07-01T12:00:00Z'), 'Asia/Dhaka'),
    `${sda.shower.name}, ${expectedDay}`,
  );
});
