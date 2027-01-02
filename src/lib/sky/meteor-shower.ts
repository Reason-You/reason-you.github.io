import {
  Body,
  Equator,
  GeoVector,
  Horizon,
  MakeTime,
  Observer,
  RotateVector,
  Rotation_EQJ_ECL,
  Rotation_EQJ_EQD,
  SphereFromVector,
  Vector,
} from 'astronomy-engine';
import type { ObserverSpec } from './constants';
import { horizonToVector, projectSkyDirection, projectSkyDirectionSegment, type Camera, type SkyDirectionVector } from './projection';
import type { SkyView } from './look-up';
import { poleAxis, SIDEREAL_DAY_MS } from './star-trails';

const DEG = Math.PI / 180;
const HOUR = Math.PI / 12;
const DAY_MS = 86_400_000;
const SIDEREAL_YEAR_MS = 365.25636 * DAY_MS;
const HALF_HOUR_MS = 30 * 60 * 1000;
const ROT_EQJ_ECL = Rotation_EQJ_ECL();

export const SHOWER_PLAYBACK_SEC = 12;
export const SHOWER_SPEED_FAST = 300; // 1 hour in 12 s
export const SHOWER_SPEED_TIMELAPSE = 600; // 2 hours in 12 s
export const SHOWER_RICH_HOURLY_THRESHOLD = 60;
export const SHOWER_MIN_EXPECTED_DARK = 5.0;
export const SHOWER_MAX_EFFECTIVE_LM = 6.8;
export const SHOWER_MIN_EFFECTIVE_LM = 3.5;
const INTERVAL_SAMPLES = 6;

export interface MeteorShowerDefinition {
  id: 'QUA' | 'LYR' | 'ETA' | 'SDA' | 'PER' | 'ORI' | 'LEO' | 'GEM' | 'URS';
  name: string;
  /**
   * Modern IAU constellation wireframe drawn for visual orientation near the radiant
   * (Boötes for the Quadrantids, whose historical namesake is the obsolete Quadrans Muralis;
   * traditional namesake constellations for the other showers, even when a peak radiant
   * sits near or across an adjacent IAU constellation line).
   */
  constellationId: 'Boo' | 'Lyr' | 'Aqr' | 'Per' | 'Ori' | 'Leo' | 'Gem' | 'UMi';
  /** Peak solar longitude in J2000.0 ecliptic degrees (IMO standard). */
  peakSolarLonJ2000: number;
  /** Radiant right ascension at peak (J2000 degrees). */
  raDeg: number;
  /** Radiant declination at peak (J2000 degrees). */
  decDeg: number;
  /** Daily radiant drift in RA (degrees per degree of solar longitude). */
  driftRaDeg: number;
  /** Daily radiant drift in Dec (degrees per degree of solar longitude). */
  driftDecDeg: number;
  /** IMO baseline peak Zenithal Hourly Rate (Lm = 6.5). */
  zhr: number;
  /** IMO population index r (IMO Meteor Shower Calendar Table 5). */
  populationIndex: number;
  /** Half-width at half-maximum in degrees of solar longitude. */
  hwhmDeg: number;
  /** Default time-lapse multiplier (300x = 1 h or 600x = 2 h over 12 s). */
  playbackSpeed: number;
  /** Geocentric entry velocity in km/s (IMO standard). */
  velocityKmS: number;
  /** Spectroscopy-inspired palette hint: oxygen cyan-green (fast), sodium amber-gold (slow), magnesium blue-white. */
  spectrum: 'oxygen' | 'sodium' | 'magnesium';
}

/**
 * Nine major annual IMO showers covering northern, equatorial, and southern skies
 * across all seasons. Parameters follow IMO Meteor Shower Calendar baseline values
 * anchored to J2000.0 solar longitude so geometric timing remains valid for 100+ years.
 */
export const MAJOR_METEOR_SHOWERS: readonly MeteorShowerDefinition[] = [
  { id: 'QUA', name: 'Quadrantids', constellationId: 'Boo', peakSolarLonJ2000: 283.15, raDeg: 230, decDeg: 49, driftRaDeg: 0.6, driftDecDeg: -0.2, zhr: 80, populationIndex: 2.1, hwhmDeg: 0.25, playbackSpeed: SHOWER_SPEED_FAST, velocityKmS: 41, spectrum: 'magnesium' },
  { id: 'LYR', name: 'Lyrids', constellationId: 'Lyr', peakSolarLonJ2000: 32.32, raDeg: 271, decDeg: 34, driftRaDeg: 1.1, driftDecDeg: 0.0, zhr: 18, populationIndex: 2.1, hwhmDeg: 1.2, playbackSpeed: SHOWER_SPEED_TIMELAPSE, velocityKmS: 49, spectrum: 'magnesium' },
  { id: 'ETA', name: 'Eta Aquariids', constellationId: 'Aqr', peakSolarLonJ2000: 45.5, raDeg: 338, decDeg: -1, driftRaDeg: 0.9, driftDecDeg: 0.4, zhr: 50, populationIndex: 2.4, hwhmDeg: 3.5, playbackSpeed: SHOWER_SPEED_TIMELAPSE, velocityKmS: 66, spectrum: 'oxygen' },
  { id: 'SDA', name: 'Southern Delta Aquariids', constellationId: 'Aqr', peakSolarLonJ2000: 128.0, raDeg: 340, decDeg: -16, driftRaDeg: 0.7, driftDecDeg: 0.2, zhr: 25, populationIndex: 2.5, hwhmDeg: 5.0, playbackSpeed: SHOWER_SPEED_TIMELAPSE, velocityKmS: 41, spectrum: 'sodium' },
  { id: 'PER', name: 'Perseids', constellationId: 'Per', peakSolarLonJ2000: 140.0, raDeg: 48, decDeg: 58, driftRaDeg: 1.3, driftDecDeg: 0.1, zhr: 100, populationIndex: 2.2, hwhmDeg: 1.6, playbackSpeed: SHOWER_SPEED_FAST, velocityKmS: 59, spectrum: 'oxygen' },
  { id: 'ORI', name: 'Orionids', constellationId: 'Ori', peakSolarLonJ2000: 208.0, raDeg: 95, decDeg: 16, driftRaDeg: 0.7, driftDecDeg: 0.1, zhr: 20, populationIndex: 2.5, hwhmDeg: 3.5, playbackSpeed: SHOWER_SPEED_TIMELAPSE, velocityKmS: 66, spectrum: 'oxygen' },
  { id: 'LEO', name: 'Leonids', constellationId: 'Leo', peakSolarLonJ2000: 235.27, raDeg: 152, decDeg: 22, driftRaDeg: 0.7, driftDecDeg: -0.4, zhr: 15, populationIndex: 2.5, hwhmDeg: 1.5, playbackSpeed: SHOWER_SPEED_TIMELAPSE, velocityKmS: 71, spectrum: 'oxygen' },
  { id: 'GEM', name: 'Geminids', constellationId: 'Gem', peakSolarLonJ2000: 262.2, raDeg: 112, decDeg: 33, driftRaDeg: 1.0, driftDecDeg: -0.1, zhr: 150, populationIndex: 2.6, hwhmDeg: 1.1, playbackSpeed: SHOWER_SPEED_FAST, velocityKmS: 35, spectrum: 'sodium' },
  { id: 'URS', name: 'Ursids', constellationId: 'UMi', peakSolarLonJ2000: 270.7, raDeg: 217, decDeg: 76, driftRaDeg: 0.0, driftDecDeg: 0.0, zhr: 10, populationIndex: 2.8, hwhmDeg: 0.8, playbackSpeed: SHOWER_SPEED_TIMELAPSE, velocityKmS: 33, spectrum: 'sodium' },
] as const;

export interface RadiantHorizontal {
  altitude: number;
  azimuth: number;
  direction: SkyDirectionVector;
}

export interface MeteorShowerPlan {
  shower: MeteorShowerDefinition;
  /** Playback start instant in UTC milliseconds. */
  startMs: number;
  /** Virtual sky time elapsed across the 12 s showcase. */
  spanMs: number;
  /** Effective time-lapse multiplier (300x = 1 h, 600x = 2 h). */
  playbackSpeed: number;
  /** Wall duration in seconds. */
  playbackSec: number;
  /** Peak UTC timestamp for this annual return. */
  peakMs: number;
  /** Maximum solar altitude across the playback interval (degrees). */
  maxSunAltitude: number;
  /** Minimum radiant altitude across the playback interval (degrees). */
  minRadiantAltitude: number;
  /** Expected dark-sky (Lm = 6.5) meteor count across the playback interval. */
  expectedDarkCount: number;
  /** Camera view aimed at the midpoint radiant so portrait & desktop stay framed. */
  cameraView: SkyView;
  /** Midpoint radiant coordinates in horizontal frame. */
  midpointRadiant: RadiantHorizontal;
  /** Quality pass that matched ('strict' | 'twilight' | 'polar' | 'fallback'). */
  pass: 'strict' | 'twilight' | 'polar' | 'fallback';
}

export interface ScheduledShowerMeteor {
  id: number;
  kind: 'shower' | 'sporadic';
  /** Wall-clock spawn time in seconds within [0, playbackSec]. */
  spawnSec: number;
  /** Natural visual flight duration in wall-clock seconds. */
  durationSec: number;
  /** Unit ENU start direction in local sky frame at `spawnSec`. */
  startDir: SkyDirectionVector;
  /** Unit ENU end direction in local sky frame at `spawnSec`. */
  endDir: SkyDirectionVector;
  /** Visual brightness gain (controls stroke width and core/plume photometry). */
  gain: number;
  /** True for occasional bright fireballs. */
  fireball: boolean;
  /** True for the single choreographed climax bolide with flash, fragments & persistent train. */
  bolide?: boolean;
  /** Spectroscopy-inspired emission palette class. */
  spectrum: 'oxygen' | 'sodium' | 'magnesium';
  /** Persistent ionized train duration in wall seconds (for bolides / bright fireballs). */
  trainDurationSec?: number;
  /** Terminal fragmentation ember angular offsets (radians) for climax bolides. */
  fragments?: readonly { lateralRad: number; lagFraction: number; startU: number }[];
}

/**
 * Rotate a meteor's spawn-instant local ENU direction forward with the celestial sphere
 * so stacked composite traces remain rigidly registered to the turning stars and radiant.
 */
export function coRotateDirection(
  dir: SkyDirectionVector,
  latitudeDeg: number,
  deltaVirtualMs: number,
): SkyDirectionVector {
  if (Math.abs(deltaVirtualMs) < 1) return dir;
  const axis = poleAxis(latitudeDeg);
  const angle = -(2 * Math.PI * deltaVirtualMs) / SIDEREAL_DAY_MS;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const d = axis[0] * dir[0] + axis[1] * dir[1] + axis[2] * dir[2];
  const inv = 1 - cos;
  return [
    dir[0] * cos + (axis[1] * dir[2] - axis[2] * dir[1]) * sin + axis[0] * d * inv,
    dir[1] * cos + (axis[2] * dir[0] - axis[0] * dir[2]) * sin + axis[1] * d * inv,
    dir[2] * cos + (axis[0] * dir[1] - axis[1] * dir[0]) * sin + axis[2] * d * inv,
  ];
}

function circularDiffDeg(a: number, b: number): number {
  return ((a - b) % 360 + 540) % 360 - 180;
}

/** Sun's apparent ecliptic longitude in the fixed J2000.0 frame [0, 360). */
export function sunLongitudeJ2000(date: Date): number {
  const vec = GeoVector(Body.Sun, date, true);
  const ecl = RotateVector(ROT_EQJ_ECL, vec);
  const sph = SphereFromVector(ecl);
  return ((sph.lon % 360) + 360) % 360;
}

function bisectSolarLongitudeJ2000(targetLon: number, guessMs: number): number {
  let lo = guessMs - 5 * DAY_MS;
  let hi = guessMs + 5 * DAY_MS;
  for (let i = 0; i < 18; i += 1) {
    const mid = (lo + hi) / 2;
    if (circularDiffDeg(sunLongitudeJ2000(new Date(mid)), targetLon) < 0) lo = mid;
    else hi = mid;
  }
  return Math.round((lo + hi) / 2);
}

function searchHalfWindowDays(shower: MeteorShowerDefinition): number {
  return Math.max(1.5, Math.min(4.0, shower.hwhmDeg * 1.5));
}

/** Find all J2000 peak timestamps of a shower whose search window overlaps [fromMs, fromMs + 368d]. */
export function findShowerPeaksInWindow(shower: MeteorShowerDefinition, fromMs: number): number[] {
  const halfDays = searchHalfWindowDays(shower);
  const anchor = fromMs - (halfDays + 0.01) * DAY_MS;
  const startLon = sunLongitudeJ2000(new Date(anchor));
  const deltaDeg = ((shower.peakSolarLonJ2000 - startLon) % 360 + 360) % 360;
  const guess = anchor + (deltaDeg / 360) * SIDEREAL_YEAR_MS;
  const primary = bisectSolarLongitudeJ2000(shower.peakSolarLonJ2000, guess);
  const peaks: number[] = [];
  for (const offset of [-1, 0, 1]) {
    const candidate = offset === 0 ? primary : bisectSolarLongitudeJ2000(shower.peakSolarLonJ2000, primary + offset * SIDEREAL_YEAR_MS);
    if (candidate >= anchor && candidate <= fromMs + 368 * DAY_MS) {
      if (!peaks.some(existing => Math.abs(existing - candidate) < 200 * DAY_MS)) {
        peaks.push(candidate);
      }
    }
  }
  return peaks.sort((a, b) => a - b);
}

function sunAltitudeAt(date: Date, geoObserver: Observer): number {
  const eq = Equator(Body.Sun, date, geoObserver, true, true);
  return Horizon(date, geoObserver, eq.ra, eq.dec, 'normal').altitude;
}

/** Instantaneous Gaussian ZHR profile around the J2000 peak solar longitude. */
export function showerZhrAt(shower: MeteorShowerDefinition, deltaLonDeg: number): number {
  const x = deltaLonDeg / shower.hwhmDeg;
  return shower.zhr * Math.exp(-Math.LN2 * x * x);
}

/**
 * Radiant position in the observer's horizontal ENU frame at `date`,
 * applying daily radiant drift in J2000 and full precession/nutation to epoch of date.
 */
export function radiantHorizontalAt(
  shower: MeteorShowerDefinition,
  date: Date,
  observer: Pick<ObserverSpec, 'latitude' | 'longitude'>,
  deltaLonDeg?: number,
): RadiantHorizontal {
  const dLon = deltaLonDeg ?? circularDiffDeg(sunLongitudeJ2000(date), shower.peakSolarLonJ2000);
  const raJ2000 = (((shower.raDeg + shower.driftRaDeg * dLon) % 360) + 360) % 360;
  const decJ2000 = Math.max(-89.9, Math.min(89.9, shower.decDeg + shower.driftDecDeg * dLon));
  const decRad = decJ2000 * DEG;
  const raRad = raJ2000 * DEG;
  const vEqj = new Vector(
    Math.cos(decRad) * Math.cos(raRad),
    Math.cos(decRad) * Math.sin(raRad),
    Math.sin(decRad),
    MakeTime(date),
  );
  const vEqd = RotateVector(Rotation_EQJ_EQD(date), vEqj);
  const raHours = (((Math.atan2(vEqd.y, vEqd.x) / HOUR) % 24) + 24) % 24;
  const decDeg = Math.atan2(vEqd.z, Math.hypot(vEqd.x, vEqd.y)) / DEG;
  const geoObserver = new Observer(observer.latitude, observer.longitude, 10);
  const hor = Horizon(date, geoObserver, raHours, decDeg, 'normal');
  return {
    altitude: hor.altitude,
    azimuth: hor.azimuth,
    direction: horizonToVector(hor.altitude, hor.azimuth),
  };
}

interface EvaluatedInterval {
  shower: MeteorShowerDefinition;
  peakMs: number;
  startMs: number;
  spanMs: number;
  playbackSpeed: number;
  maxSunAltitude: number;
  minRadiantAltitude: number;
  expectedDarkCount: number;
  midpointRadiant: RadiantHorizontal;
}

function evaluateInterval(
  shower: MeteorShowerDefinition,
  peakMs: number,
  startMs: number,
  playbackSpeed: number,
  observer: Pick<ObserverSpec, 'latitude' | 'longitude'>,
  geoObserver: Observer,
  sunLimitDeg: number,
  minRadiantAltDeg: number,
  minExpectedDark: number,
): EvaluatedInterval | null {
  const spanMs = SHOWER_PLAYBACK_SEC * playbackSpeed * 1000;
  const spanHours = spanMs / 3_600_000;
  let maxSunAltitude = -999;
  let minRadiantAltitude = 999;
  let weightedSum = 0;
  let midpointRadiant: RadiantHorizontal | null = null;
  const midIndex = Math.floor(INTERVAL_SAMPLES / 2);

  for (let i = 0; i <= INTERVAL_SAMPLES; i += 1) {
    const tMs = startMs + (spanMs * i) / INTERVAL_SAMPLES;
    const date = new Date(tMs);
    const sunAlt = sunAltitudeAt(date, geoObserver);
    if (sunAlt > sunLimitDeg) return null;
    if (sunAlt > maxSunAltitude) maxSunAltitude = sunAlt;

    const dLon = circularDiffDeg(sunLongitudeJ2000(date), shower.peakSolarLonJ2000);
    const radiant = radiantHorizontalAt(shower, date, observer, dLon);
    if (radiant.altitude < minRadiantAltDeg) return null;
    if (radiant.altitude < minRadiantAltitude) minRadiantAltitude = radiant.altitude;
    if (i === midIndex) midpointRadiant = radiant;

    const weight = i === 0 || i === INTERVAL_SAMPLES ? 0.5 : 1.0;
    weightedSum += weight * showerZhrAt(shower, dLon) * Math.sin(radiant.altitude * DEG);
  }

  const expectedDarkCount = (weightedSum / INTERVAL_SAMPLES) * spanHours;
  if (expectedDarkCount < minExpectedDark || !midpointRadiant) return null;
  return {
    shower,
    peakMs,
    startMs,
    spanMs,
    playbackSpeed,
    maxSunAltitude,
    minRadiantAltitude,
    expectedDarkCount,
    midpointRadiant,
  };
}

function cameraForMidpoint(midpoint: RadiantHorizontal): SkyView {
  return {
    azimuth: ((midpoint.azimuth % 360) + 360) % 360,
    altitude: Math.max(24, Math.min(82, midpoint.altitude)),
  };
}

/**
 * Select the soonest observable major meteor shower window from `fromDate`
 * at `observer`, verified for full-interval darkness, radiant altitude,
 * and integrated IMO dark-sky flux. Chronologically pruned so a cold lookup
 * runs in a few milliseconds and stays valid across 100+ years (2026–2126).
 */
export function selectNextMeteorShower(
  observer: Pick<ObserverSpec, 'latitude' | 'longitude'>,
  fromDate: Date,
): MeteorShowerPlan {
  const fromMs = fromDate.getTime();
  const geoObserver = new Observer(observer.latitude, observer.longitude, 10);

  const candidates: Array<{
    shower: MeteorShowerDefinition;
    peakMs: number;
    startSearch: number;
    endSearch: number;
  }> = [];

  for (const shower of MAJOR_METEOR_SHOWERS) {
    const halfDays = searchHalfWindowDays(shower);
    for (const peakMs of findShowerPeaksInWindow(shower, fromMs)) {
      const startSearch = Math.max(fromMs, peakMs - halfDays * DAY_MS);
      const endSearch = peakMs + halfDays * DAY_MS;
      if (startSearch <= endSearch) {
        candidates.push({ shower, peakMs, startSearch, endSearch });
      }
    }
  }
  candidates.sort((a, b) => a.startSearch - b.startSearch);

  const passes: ReadonlyArray<{
    sunLimit: number;
    minAlt: number;
    minExp: number;
    pass: MeteorShowerPlan['pass'];
  }> = [
    { sunLimit: -12, minAlt: 15, minExp: SHOWER_MIN_EXPECTED_DARK, pass: 'strict' },
    { sunLimit: -6, minAlt: 15, minExp: SHOWER_MIN_EXPECTED_DARK, pass: 'twilight' },
    { sunLimit: -6, minAlt: 12, minExp: 2.0, pass: 'polar' },
    { sunLimit: -2, minAlt: 5, minExp: 0.1, pass: 'fallback' },
  ];

  for (const { sunLimit, minAlt, minExp, pass } of passes) {
    let bestOverall: EvaluatedInterval | null = null;
    for (const candidate of candidates) {
      if (bestOverall && candidate.startSearch >= bestOverall.startMs) break;
      let best1h: EvaluatedInterval | null = null;
      let best2h: EvaluatedInterval | null = null;
      const firstTick = Math.ceil(candidate.startSearch / HALF_HOUR_MS) * HALF_HOUR_MS;
      for (let t = firstTick; t <= candidate.endSearch; t += HALF_HOUR_MS) {
        const res1h = evaluateInterval(
          candidate.shower,
          candidate.peakMs,
          t,
          SHOWER_SPEED_FAST,
          observer,
          geoObserver,
          sunLimit,
          minAlt,
          minExp,
        );
        if (res1h && (!best1h || res1h.expectedDarkCount > best1h.expectedDarkCount)) {
          best1h = res1h;
        }
        const res2h = evaluateInterval(
          candidate.shower,
          candidate.peakMs,
          t,
          SHOWER_SPEED_TIMELAPSE,
          observer,
          geoObserver,
          sunLimit,
          minAlt,
          minExp,
        );
        if (res2h && (!best2h || res2h.expectedDarkCount > best2h.expectedDarkCount)) {
          best2h = res2h;
        }
      }
      // Rich peak windows (>= 60/h dark) run at 300x (1 h in 12 s); moderate showers
      // and peak flanks step up to 600x (2 h in 12 s) whenever a full 2 h dark window fits.
      const bestForPeak =
        best1h && best1h.expectedDarkCount >= SHOWER_RICH_HOURLY_THRESHOLD
          ? best1h
          : best2h ?? best1h;
      if (bestForPeak && (!bestOverall || bestForPeak.startMs < bestOverall.startMs)) {
        bestOverall = bestForPeak;
      }
    }
    if (bestOverall) {
      return {
        shower: bestOverall.shower,
        startMs: bestOverall.startMs,
        spanMs: bestOverall.spanMs,
        playbackSpeed: bestOverall.playbackSpeed,
        playbackSec: SHOWER_PLAYBACK_SEC,
        peakMs: bestOverall.peakMs,
        maxSunAltitude: bestOverall.maxSunAltitude,
        minRadiantAltitude: bestOverall.minRadiantAltitude,
        expectedDarkCount: bestOverall.expectedDarkCount,
        cameraView: cameraForMidpoint(bestOverall.midpointRadiant),
        midpointRadiant: bestOverall.midpointRadiant,
        pass,
      };
    }
  }

  // Unreachable for any Earth coordinate in 1900–2200; defensive fallback to Perseids peak.
  const fallbackShower = MAJOR_METEOR_SHOWERS[4];
  const fallbackPeak = findShowerPeaksInWindow(fallbackShower, fromMs)[0] ?? fromMs;
  const fallbackMid = radiantHorizontalAt(fallbackShower, new Date(fallbackPeak), observer);
  return {
    shower: fallbackShower,
    startMs: fallbackPeak,
    spanMs: SHOWER_PLAYBACK_SEC * SHOWER_SPEED_FAST * 1000,
    playbackSpeed: SHOWER_SPEED_FAST,
    playbackSec: SHOWER_PLAYBACK_SEC,
    peakMs: fallbackPeak,
    maxSunAltitude: sunAltitudeAt(new Date(fallbackPeak), geoObserver),
    minRadiantAltitude: fallbackMid.altitude,
    expectedDarkCount: 10,
    cameraView: cameraForMidpoint(fallbackMid),
    midpointRadiant: fallbackMid,
    pass: 'fallback',
  };
}

/**
 * Advance to the next observable annual meteor shower window after `currentPlan`
 * (used by the 15/15 observatory "Next shower" tour control). Skips past the
 * current shower's active window so mid-latitude sites cycle through the year
 * cleanly while extreme polar sites advance to their next dark-sky return.
 */
export function selectNextAnnualShower(
  observer: Pick<ObserverSpec, 'latitude' | 'longitude'>,
  currentPlan: Pick<MeteorShowerPlan, 'shower' | 'peakMs' | 'startMs' | 'spanMs'>,
): MeteorShowerPlan {
  const halfDays = searchHalfWindowDays(currentPlan.shower);
  const afterCurrentWindowMs = Math.max(
    currentPlan.peakMs + (halfDays + 0.5) * DAY_MS,
    currentPlan.startMs + currentPlan.spanMs + 2 * DAY_MS,
  );
  return selectNextMeteorShower(observer, new Date(afterCurrentWindowMs));
}

/**
 * Format compact label for the Campfire Log button (e.g. "Quadrantids, Jan 4" or
 * "Quadrantids, Jan 4, 2028" when the window lies in a different calendar year).
 */
export function formatShowerPreviewLabel(
  plan: Pick<MeteorShowerPlan, 'shower' | 'startMs'>,
  referenceDate: Date = new Date(),
  timeZone?: string,
): string {
  const target = new Date(plan.startMs);
  const yearFormatter = new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric' });
  const sameYear = yearFormatter.format(target) === yearFormatter.format(referenceDate);
  const dateText = new Intl.DateTimeFormat('en-US', {
    timeZone,
    month: 'short',
    day: 'numeric',
    ...(sameYear ? {} : { year: 'numeric' }),
  }).format(target);
  return `${plan.shower.name}, ${dateText}`;
}

/** Observed IMO meteor count across the playback window after capping Lm to [3.5, 6.8]. */
export function observedShowerCount(
  plan: Pick<MeteorShowerPlan, 'shower' | 'expectedDarkCount'>,
  limitingMagnitude: number,
): number {
  const lm = Math.max(SHOWER_MIN_EFFECTIVE_LM, Math.min(SHOWER_MAX_EFFECTIVE_LM, limitingMagnitude));
  return plan.expectedDarkCount * Math.pow(plan.shower.populationIndex, -(6.5 - lm));
}

function normalize(v: SkyDirectionVector): SkyDirectionVector {
  const len = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / len, v[1] / len, v[2] / len];
}

function cross(a: SkyDirectionVector, b: SkyDirectionVector): SkyDirectionVector {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

function dot(a: SkyDirectionVector, b: SkyDirectionVector): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function tangentBasis(dir: SkyDirectionVector): { u: SkyDirectionVector; v: SkyDirectionVector } {
  const ref: SkyDirectionVector = Math.abs(dir[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
  const u = normalize(cross(ref, dir));
  const v = normalize(cross(dir, u));
  return { u, v };
}

function moveFromRadiant(
  radiant: SkyDirectionVector,
  tangentDir: SkyDirectionVector,
  angleRad: number,
): SkyDirectionVector {
  const c = Math.cos(angleRad);
  const s = Math.sin(angleRad);
  return normalize([
    radiant[0] * c + tangentDir[0] * s,
    radiant[1] * c + tangentDir[1] * s,
    radiant[2] * c + tangentDir[2] * s,
  ]);
}

function createSeededRandom(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4_294_967_296;
  };
}

function samplePoisson(lambda: number, random: () => number): number {
  if (lambda <= 0) return 0;
  if (lambda > 30) {
    // Normal approximation for high expected counts (Box-Muller).
    const u1 = Math.max(1e-7, random());
    const u2 = random();
    const z = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
    return Math.max(0, Math.round(lambda + Math.sqrt(lambda) * z));
  }
  const limit = Math.exp(-lambda);
  let k = 0;
  let p = 1;
  do {
    k += 1;
    p *= random();
  } while (p > limit);
  return k - 1;
}

/**
 * Generate a physically grounded meteor schedule radiating from the shower's
 * live radiant plus a subtle sporadic background, calibrated to local light pollution.
 *
 * Individual meteor flight durations stay natural (0.45–1.35 s wall time) while
 * arrival frequency reflects the accelerated IMO flux.
 */
export function generateMeteorShowerSchedule(
  plan: MeteorShowerPlan,
  observer: Pick<ObserverSpec, 'latitude' | 'longitude'>,
  limitingMagnitude: number,
  camera?: Camera | null,
  seed?: number,
): ScheduledShowerMeteor[] {
  const random = seed !== undefined
    ? createSeededRandom(seed)
    : Math.random;

  const lm = Math.max(SHOWER_MIN_EFFECTIVE_LM, Math.min(SHOWER_MAX_EFFECTIVE_LM, limitingMagnitude));
  const rawExpected = observedShowerCount(plan, lm);
  // Wide-field camera centered on the radiant captures almost all radiant meteors;
  // avoid double-discounting while preserving the dark-sky vs city ratio and guaranteeing
  // a lively minimum shower in bright cities.
  const sampledShower = samplePoisson(rawExpected * 0.95, random);
  const showerCount = Math.max(14, Math.min(140, sampledShower));

  const spanHours = plan.spanMs / 3_600_000;
  const sporadicExpected = 6.0 * Math.pow(3.0, -(6.5 - lm)) * spanHours * 0.8;
  const sporadicCount = Math.min(10, Math.max(2, samplePoisson(sporadicExpected, random)));

  const cityBias = Math.max(0, (6.0 - lm) / 2.5); // 0 in dark sky, ~0.8 in city
  const speedFactor = Math.max(0.76, Math.min(1.22, 50 / plan.shower.velocityKmS));

  // Pre-sample radiant directions across the playback window for fast interpolation.
  const radiantSamples: SkyDirectionVector[] = [];
  for (let i = 0; i <= 6; i += 1) {
    const tMs = plan.startMs + (plan.spanMs * i) / 6;
    radiantSamples.push(radiantHorizontalAt(plan.shower, new Date(tMs), observer).direction);
  }
  const radiantAtFraction = (frac: number): SkyDirectionVector => {
    const scaled = Math.max(0, Math.min(6, frac * 6));
    const idx = Math.min(5, Math.floor(scaled));
    const alpha = scaled - idx;
    const a = radiantSamples[idx];
    const b = radiantSamples[idx + 1];
    return normalize([
      a[0] + (b[0] - a[0]) * alpha,
      a[1] + (b[1] - a[1]) * alpha,
      a[2] + (b[2] - a[2]) * alpha,
    ]);
  };

  const meteors: ScheduledShowerMeteor[] = [];
  let nextId = 1;
  const guaranteedInFrame = camera ? Math.min(showerCount, 12) : 0;

  for (let i = 0; i < showerCount; i += 1) {
    // Schedule opening shower meteors early before evaluating their radiant
    // so every trajectory radiates strictly outward from its exact spawn instant.
    const frac = i === 0
      ? 0.015 + random() * 0.015
      : i === 1
        ? 0.035 + random() * 0.03
        : 0.04 + random() * 0.88;
    const spawnSec = frac * plan.playbackSec;
    const radiant = radiantAtFraction(frac);
    const { u, v } = tangentBasis(radiant);
    const requireInFrame = i < guaranteedInFrame;

    let startDir: SkyDirectionVector | null = null;
    let endDir: SkyDirectionVector | null = null;
    let fallbackStart: SkyDirectionVector | null = null;
    let fallbackEnd: SkyDirectionVector | null = null;
    const attempts = requireInFrame ? 48 : 16;

    for (let attempt = 0; attempt < attempts; attempt += 1) {
      const phi = attempt >= 32
        ? ((attempt - 32) / 16) * Math.PI * 2 + random() * 0.15
        : random() * Math.PI * 2;
      const tangent: SkyDirectionVector = [
        u[0] * Math.cos(phi) + v[0] * Math.sin(phi),
        u[1] * Math.cos(phi) + v[1] * Math.sin(phi),
        u[2] * Math.cos(phi) + v[2] * Math.sin(phi),
      ];
      // Wide-field radiant perspective: spread 5°–42° across the sky dome so
      // meteors close to the radiant stay crisp and foreshortened while mid/outer
      // meteors sweep 130–300 px arcs, clearly grander than the ambient background.
      const maxOffset = requireInFrame && attempt >= 16 ? 14 : 37;
      const offsetDeg = 5 + Math.pow(random(), 0.82) * maxOffset;
      const foreshorten = Math.max(0.48, Math.min(1.5, Math.sin(offsetDeg * DEG) * 2.45));
      const arcDeg = (11 + random() * 14) * foreshorten;
      const sDir = moveFromRadiant(radiant, tangent, offsetDeg * DEG);
      const eDir = moveFromRadiant(radiant, tangent, (offsetDeg + arcDeg) * DEG);
      if (sDir[2] > 0.04 && eDir[2] > 0.025) {
        if (!fallbackStart) {
          fallbackStart = sDir;
          fallbackEnd = eDir;
        }
        const seg = requireInFrame && camera ? projectSkyDirectionSegment(sDir, eDir, camera) : null;
        const drawable = !requireInFrame || !camera || (
          seg !== null &&
          Math.hypot(seg.to.x - seg.from.x, seg.to.y - seg.from.y) >= 18
        );
        if (drawable) {
          startDir = sDir;
          endDir = eDir;
          break;
        }
      }
    }
    if (!startDir || !endDir) {
      if (requireInFrame && camera) continue;
      startDir = fallbackStart;
      endDir = fallbackEnd;
    }
    if (!startDir || !endDir) continue;

    const fireball = random() < (0.085 + cityBias * 0.04);
    const gain = fireball
      ? 3.4 + random() * 2.6
      : 1.35 + Math.pow(random(), 1.35 - cityBias * 0.35) * 1.85 + cityBias * 0.35;
    const durationSec = (fireball ? 1.05 + random() * 0.48 : 0.62 + random() * 0.46) * speedFactor;
    const spectrum: ScheduledShowerMeteor['spectrum'] =
      random() < 0.72
        ? plan.shower.spectrum
        : plan.shower.spectrum === 'oxygen'
          ? 'sodium'
          : plan.shower.spectrum === 'magnesium'
            ? 'sodium'
            : 'magnesium';

    meteors.push({
      id: nextId++,
      kind: 'shower',
      spawnSec,
      durationSec,
      startDir,
      endDir,
      gain,
      fireball,
      spectrum,
      trainDurationSec: fireball && random() < 0.45 ? 1.8 + random() * 1.0 : undefined,
    });
  }

  // Choreograph one unmistakable climax bolide around 58%–70% of the playback:
  // evaluates co-rotated flare and terminal fragmentation head positions so the
  // bolide climax stays reliably inside desktop and narrow portrait viewports.
  {
    const bolideFrac = 0.58 + random() * 0.11;
    const bolideSpawnSec = bolideFrac * plan.playbackSec;
    const bolideDurationSec = (1.35 + random() * 0.22) * speedFactor;
    const radiant = radiantAtFraction(bolideFrac);
    const { u, v } = tangentBasis(radiant);
    let bStart: SkyDirectionVector | null = null;
    let bEnd: SkyDirectionVector | null = null;
    let bestScore = -1;
    const marginX = camera ? Math.min(28, camera.width * 0.08) : 0;
    const marginY = camera ? Math.min(28, camera.height * 0.08) : 0;
    const insideCamera = (dir: SkyDirectionVector): boolean => {
      if (!camera) return true;
      if (dir[2] <= 0.03) return false;
      const pt = projectSkyDirection(dir, camera);
      return Boolean(
        pt &&
        pt.x >= marginX &&
        pt.x <= camera.width - marginX &&
        pt.y >= marginY &&
        pt.y <= camera.height - marginY,
      );
    };
    const slerpDir = (a: SkyDirectionVector, b: SkyDirectionVector, t: number): SkyDirectionVector =>
      normalize([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]);

    for (let attempt = 0; attempt < 72; attempt += 1) {
      const phi = (attempt / 36) * Math.PI * 2 + random() * 0.18;
      const tangent: SkyDirectionVector = [
        u[0] * Math.cos(phi) + v[0] * Math.sin(phi),
        u[1] * Math.cos(phi) + v[1] * Math.sin(phi),
        u[2] * Math.cos(phi) + v[2] * Math.sin(phi),
      ];
      const tight = attempt >= 36;
      const offsetDeg = (tight ? 4.5 : 7) + random() * (tight ? 6 : 12);
      const arcDeg = (tight ? 12 : 18) + random() * (tight ? 7 : 11);
      const sDir = moveFromRadiant(radiant, tangent, offsetDeg * DEG);
      const eDir = moveFromRadiant(radiant, tangent, (offsetDeg + arcDeg) * DEG);
      if (sDir[2] <= 0.06 || eDir[2] <= 0.04) continue;
      if (!camera) {
        bStart = sDir;
        bEnd = eDir;
        break;
      }
      const seg = projectSkyDirectionSegment(sDir, eDir, camera);
      if (!seg) continue;
      const px = Math.hypot(seg.to.x - seg.from.x, seg.to.y - seg.from.y);
      // Evaluate exact co-rotated head positions at peak flare (u=0.55) and terminal fragments (u=0.72, 0.88).
      let climaxVisible = 0;
      for (const sampleU of [0.55, 0.72, 0.88]) {
        const headT = 1 - Math.pow(1 - sampleU, 1.45);
        const rawHead = slerpDir(sDir, eDir, headT);
        const skyElapsed = Math.min(plan.playbackSec, bolideSpawnSec + sampleU * bolideDurationSec);
        const deltaMs = Math.max(0, skyElapsed - bolideSpawnSec) * plan.playbackSpeed * 1000;
        const rotHead = coRotateDirection(rawHead, observer.latitude, deltaMs);
        if (insideCamera(rotHead)) climaxVisible += 1;
      }
      const score = climaxVisible * 1000 + Math.min(px, 400);
      if (score > bestScore) {
        bestScore = score;
        bStart = sDir;
        bEnd = eDir;
        if (climaxVisible === 3 && px >= Math.min(camera.width, camera.height) * 0.28) break;
      }
    }
    if (bStart && bEnd) {
      meteors.push({
        id: nextId++,
        kind: 'shower',
        spawnSec: bolideSpawnSec,
        durationSec: bolideDurationSec,
        startDir: bStart,
        endDir: bEnd,
        gain: 7.4,
        fireball: true,
        bolide: true,
        spectrum: plan.shower.spectrum,
        trainDurationSec: 3.6,
        fragments: [
          { lateralRad: 0.024, lagFraction: 0.06, startU: 0.62 },
          { lateralRad: -0.028, lagFraction: 0.09, startU: 0.68 },
          { lateralRad: 0.015, lagFraction: 0.13, startU: 0.74 },
        ],
      });
    }
  }

  // Add subtle sporadic meteors from independent directions around the view.
  const camForward = horizonToVector(plan.cameraView.altitude, plan.cameraView.azimuth);
  const { u: cu, v: cv } = tangentBasis(camForward);
  for (let i = 0; i < sporadicCount; i += 1) {
    const spawnSec = (0.08 + random() * 0.82) * plan.playbackSec;
    for (let attempt = 0; attempt < 12; attempt += 1) {
      const phi = random() * Math.PI * 2;
      const distDeg = 6 + random() * 26;
      const radial: SkyDirectionVector = [
        cu[0] * Math.cos(phi) + cv[0] * Math.sin(phi),
        cu[1] * Math.cos(phi) + cv[1] * Math.sin(phi),
        cu[2] * Math.cos(phi) + cv[2] * Math.sin(phi),
      ];
      const sDir = moveFromRadiant(camForward, radial, distDeg * DEG);
      const { u: su, v: sv } = tangentBasis(sDir);
      const travelAngle = random() * Math.PI * 2;
      const tDir: SkyDirectionVector = [
        su[0] * Math.cos(travelAngle) + sv[0] * Math.sin(travelAngle),
        su[1] * Math.cos(travelAngle) + sv[1] * Math.sin(travelAngle),
        su[2] * Math.cos(travelAngle) + sv[2] * Math.sin(travelAngle),
      ];
      // Ensure sporadic trajectory is genuinely distinct from radiant direction.
      const radMid = plan.midpointRadiant.direction;
      const awayFromRad = normalize([
        sDir[0] - radMid[0] * dot(sDir, radMid),
        sDir[1] - radMid[1] * dot(sDir, radMid),
        sDir[2] - radMid[2] * dot(sDir, radMid),
      ]);
      if (Math.abs(dot(tDir, awayFromRad)) > 0.85) continue;

      const arcDeg = 12 + random() * 14;
      const eDir = moveFromRadiant(sDir, tDir, arcDeg * DEG);
      if (sDir[2] > 0.05 && eDir[2] > 0.03) {
        meteors.push({
          id: nextId++,
          kind: 'sporadic',
          spawnSec,
          durationSec: 0.6 + random() * 0.45,
          startDir: sDir,
          endDir: eDir,
          gain: 1.2 + random() * 1.0,
          fireball: false,
          spectrum: 'sodium',
        });
        break;
      }
    }
  }

  meteors.sort((a, b) => a.spawnSec - b.spawnSec);
  return meteors;
}

/**
 * Generate a balanced static radiant star-chart overlay centered strictly on
 * `plan.midpointRadiant` for `prefers-reduced-motion: reduce`.
 */
export function createStaticRadiantChart(
  plan: MeteorShowerPlan,
  camera?: Camera | null,
): ScheduledShowerMeteor[] {
  const radiant = plan.midpointRadiant.direction;
  const { u, v } = tangentBasis(radiant);
  const streaks: ScheduledShowerMeteor[] = [];
  const count = 12;

  for (let i = 0; i < count; i += 1) {
    const basePhi = (i / count) * Math.PI * 2 + 0.22;
    const offsetDeg = 6 + (i % 3) * 8;
    const arcDeg = 11 + (i % 3) * 5;
    for (let shift = 0; shift < 4; shift += 1) {
      const phi = basePhi + shift * 0.18;
      const tangent: SkyDirectionVector = [
        u[0] * Math.cos(phi) + v[0] * Math.sin(phi),
        u[1] * Math.cos(phi) + v[1] * Math.sin(phi),
        u[2] * Math.cos(phi) + v[2] * Math.sin(phi),
      ];
      const sDir = moveFromRadiant(radiant, tangent, offsetDeg * DEG);
      const eDir = moveFromRadiant(radiant, tangent, (offsetDeg + arcDeg) * DEG);
      if (sDir[2] <= 0.04 || eDir[2] <= 0.025) continue;
      if (camera && projectSkyDirectionSegment(sDir, eDir, camera) === null && shift < 3) continue;
      streaks.push({
        id: 2000 + i,
        kind: 'shower',
        spawnSec: 0,
        durationSec: 1,
        startDir: sDir,
        endDir: eDir,
        gain: i % 4 === 0 ? 3.2 : 1.65 + (i % 3) * 0.35,
        fireball: i % 4 === 0,
        bolide: i === 2,
        spectrum: plan.shower.spectrum,
      });
      break;
    }
  }
  return streaks;
}

/**
 * Create a gentle 5-meteor celebratory burst across the current sky when the
 * 15th achievement unlocks, without changing the user's view or date.
 */
export function createCompletionCelebrationBurst(
  camera: Camera,
  random: () => number = Math.random,
): ScheduledShowerMeteor[] {
  const forward = camera.forward;
  const { u, v } = tangentBasis(forward);
  const spawnTimes = [0.08, 0.48, 0.95, 1.52, 2.15];
  const burst: ScheduledShowerMeteor[] = [];

  for (let i = 0; i < spawnTimes.length; i += 1) {
    for (let attempt = 0; attempt < 16; attempt += 1) {
      const xOffset = (random() - 0.5) * 0.62;
      const yOffset = 0.04 + random() * 0.34;
      const startDir = normalize([
        forward[0] + camera.right[0] * xOffset + camera.up[0] * yOffset,
        forward[1] + camera.right[1] * xOffset + camera.up[1] * yOffset,
        forward[2] + camera.right[2] * xOffset + camera.up[2] * yOffset,
      ]);
      const angle = (i % 2 === 0 ? -0.35 : -2.75) + (random() - 0.5) * 0.45;
      const travel = normalize([
        u[0] * Math.cos(angle) + v[0] * Math.sin(angle),
        u[1] * Math.cos(angle) + v[1] * Math.sin(angle),
        u[2] * Math.cos(angle) + v[2] * Math.sin(angle),
      ]);
      // Ensure downward-ish gentle diagonal sweep across the upper sky.
      const sweepDir = normalize([
        camera.right[0] * (i % 2 === 0 ? 0.85 : -0.85) + camera.up[0] * -0.45 + travel[0] * 0.15,
        camera.right[1] * (i % 2 === 0 ? 0.85 : -0.85) + camera.up[1] * -0.45 + travel[1] * 0.15,
        camera.right[2] * (i % 2 === 0 ? 0.85 : -0.85) + camera.up[2] * -0.45 + travel[2] * 0.15,
      ]);
      const arcRad = (9 + random() * 7) * DEG;
      const endDir = moveFromRadiant(startDir, sweepDir, arcRad);
      if (startDir[2] > 0.05 && endDir[2] > 0.03) {
        const pStart = projectSkyDirection(startDir, camera);
        const pEnd = projectSkyDirection(endDir, camera);
        const startInFrame = pStart &&
          pStart.x >= camera.width * 0.08 && pStart.x <= camera.width * 0.92 &&
          pStart.y >= camera.height * 0.05 && pStart.y <= camera.height * 0.72;
        if (startInFrame && pEnd) {
          burst.push({
            id: 1000 + i,
            kind: 'sporadic',
            spawnSec: spawnTimes[i],
            durationSec: 0.72 + random() * 0.35,
            startDir,
            endDir,
            gain: i === 2 ? 2.4 : 1.45 + random() * 0.55,
            fireball: i === 2,
            spectrum: 'sodium',
          });
          break;
        }
      }
    }
  }

  return burst;
}

/**
 * Check whether the radiant stays inside the camera viewport across the full
 * playback window (used by unit tests for 100-year desktop & mobile verification).
 */
export function isRadiantFramedForPlayback(
  plan: MeteorShowerPlan,
  observer: Pick<ObserverSpec, 'latitude' | 'longitude'>,
  camera: Camera,
  marginPx = 16,
): boolean {
  for (let i = 0; i <= INTERVAL_SAMPLES; i += 1) {
    const tMs = plan.startMs + (plan.spanMs * i) / INTERVAL_SAMPLES;
    const rad = radiantHorizontalAt(plan.shower, new Date(tMs), observer);
    const point = projectSkyDirection(rad.direction, camera);
    if (
      !point ||
      point.x < marginPx ||
      point.x > camera.width - marginPx ||
      point.y < marginPx ||
      point.y > camera.height - marginPx
    ) {
      return false;
    }
  }
  return true;
}
