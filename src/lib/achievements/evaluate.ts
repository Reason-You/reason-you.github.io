import {
  ACHIEVEMENTS,
  CAMPFIRE_DIRECTIONS,
  CONSTELLATION_DISCOVERY_COUNT,
  DAWN_FALLBACK_MS,
  DAWN_SUN_ALTITUDE_DEG,
  type AchievementId,
} from './definitions';
import { isStarlit, type MarshmallowOrigin, type MarshmallowOutcome } from './marshmallow';
import type { SkyFacing } from '../sky/look-up';
import { horizonToVector, projectSkyDirection, type Camera } from '../sky/projection';

export interface ConfirmedMarshmallow {
  type: 'marshmallow';
  eaten: number;
  outcome: MarshmallowOutcome;
  origin: MarshmallowOrigin | null;
  meteorReleased?: boolean;
}

export interface SkyLookEvent {
  type: 'look';
  directions: readonly SkyFacing[];
}

export interface PolarisSkyEvent {
  type: 'polaris';
  found: boolean;
}

export interface DawnSkyEvent {
  type: 'dawn';
  reachedDawn: boolean;
}

export interface ConstellationsSkyEvent {
  type: 'constellations';
  constellationCount: number;
}

export type AchievementEvent =
  | ConfirmedMarshmallow
  | SkyLookEvent
  | PolarisSkyEvent
  | DawnSkyEvent
  | ConstellationsSkyEvent;

/** Count unique constellations represented by currently pinned stars (ignoring stale history). */
export function countPinnedConstellations(
  pinnedIds: readonly number[],
  constellationForStar: (id: number) => { id: string } | null,
): number {
  const ids = new Set<string>();
  for (const starId of pinnedIds) {
    const constellation = constellationForStar(starId);
    if (constellation) ids.add(constellation.id);
  }
  return ids.size;
}

const DAWN_COARSE_STEP_MS = 10 * 60 * 1000;
const DAWN_FINE_STEP_MS = 60 * 1000;
const DAWN_REFINE_MARGIN_DEG = 2.0;
const DAWN_GRAZING_MARGIN_DEG = 0.25;
const DAY_MS = 24 * 60 * 60 * 1000;
const GOLDEN_RATIO_CONJUGATE = (Math.sqrt(5) - 1) / 2;

function refineSegmentExtremum(
  startMs: number,
  endMs: number,
  sunAltitudeAt: (timestampMs: number) => number,
  findMinimum: boolean,
): number {
  let a = startMs;
  let b = endMs;
  let c = b - GOLDEN_RATIO_CONJUGATE * (b - a);
  let d = a + GOLDEN_RATIO_CONJUGATE * (b - a);
  let fc = sunAltitudeAt(c);
  let fd = sunAltitudeAt(d);
  for (let iter = 0; iter < 12; iter += 1) {
    const goLeft = findMinimum ? fc < fd : fc > fd;
    if (goLeft) {
      b = d;
      d = c;
      fd = fc;
      c = b - GOLDEN_RATIO_CONJUGATE * (b - a);
      fc = sunAltitudeAt(c);
    } else {
      a = c;
      c = d;
      fc = fd;
      d = a + GOLDEN_RATIO_CONJUGATE * (b - a);
      fd = sunAltitudeAt(d);
    }
  }
  return findMinimum ? Math.min(fc, fd) : Math.max(fc, fd);
}

/** Check whether solar altitude crosses civil dawn (-6° upward) within [startMs, endMs]. */
export function hasDawnCrossingInRange(
  startMs: number,
  endMs: number,
  sunAltitudeAt: (timestampMs: number) => number,
): boolean {
  if (endMs <= startMs) return false;
  let prevMs = startMs;
  let prevAlt = sunAltitudeAt(startMs);
  while (prevMs < endMs) {
    const nextMs = Math.min(endMs, prevMs + DAWN_COARSE_STEP_MS);
    const nextAlt = sunAltitudeAt(nextMs);
    if (prevAlt < DAWN_SUN_ALTITUDE_DEG && nextAlt >= DAWN_SUN_ALTITUDE_DEG) return true;
    const nearThreshold =
      Math.min(Math.abs(prevAlt - DAWN_SUN_ALTITUDE_DEG), Math.abs(nextAlt - DAWN_SUN_ALTITUDE_DEG)) < DAWN_REFINE_MARGIN_DEG;
    if (nearThreshold && nextMs - prevMs > DAWN_FINE_STEP_MS) {
      let finePrevMs = prevMs;
      let finePrevAlt = prevAlt;
      while (finePrevMs < nextMs) {
        const fineNextMs = Math.min(nextMs, finePrevMs + DAWN_FINE_STEP_MS);
        const fineNextAlt = fineNextMs === nextMs ? nextAlt : sunAltitudeAt(fineNextMs);
        if (finePrevAlt < DAWN_SUN_ALTITUDE_DEG && fineNextAlt >= DAWN_SUN_ALTITUDE_DEG) return true;
        if (
          finePrevAlt >= DAWN_SUN_ALTITUDE_DEG &&
          fineNextAlt >= DAWN_SUN_ALTITUDE_DEG &&
          Math.min(finePrevAlt, fineNextAlt) < DAWN_SUN_ALTITUDE_DEG + DAWN_GRAZING_MARGIN_DEG
        ) {
          if (refineSegmentExtremum(finePrevMs, fineNextMs, sunAltitudeAt, true) < DAWN_SUN_ALTITUDE_DEG) {
            return true;
          }
        } else if (
          finePrevAlt < DAWN_SUN_ALTITUDE_DEG &&
          fineNextAlt < DAWN_SUN_ALTITUDE_DEG &&
          Math.max(finePrevAlt, fineNextAlt) > DAWN_SUN_ALTITUDE_DEG - DAWN_GRAZING_MARGIN_DEG
        ) {
          if (refineSegmentExtremum(finePrevMs, fineNextMs, sunAltitudeAt, false) >= DAWN_SUN_ALTITUDE_DEG) {
            return true;
          }
        }
        finePrevMs = fineNextMs;
        finePrevAlt = fineNextAlt;
      }
    } else if (
      prevAlt >= DAWN_SUN_ALTITUDE_DEG &&
      nextAlt >= DAWN_SUN_ALTITUDE_DEG &&
      Math.min(prevAlt, nextAlt) < DAWN_SUN_ALTITUDE_DEG + DAWN_GRAZING_MARGIN_DEG
    ) {
      if (refineSegmentExtremum(prevMs, nextMs, sunAltitudeAt, true) < DAWN_SUN_ALTITUDE_DEG) {
        return true;
      }
    } else if (
      prevAlt < DAWN_SUN_ALTITUDE_DEG &&
      nextAlt < DAWN_SUN_ALTITUDE_DEG &&
      Math.max(prevAlt, nextAlt) > DAWN_SUN_ALTITUDE_DEG - DAWN_GRAZING_MARGIN_DEG
    ) {
      if (refineSegmentExtremum(prevMs, nextMs, sunAltitudeAt, false) >= DAWN_SUN_ALTITUDE_DEG) {
        return true;
      }
    }
    prevMs = nextMs;
    prevAlt = nextAlt;
  }
  return false;
}

/**
 * Check whether solar altitude visits both sides of civil twilight (-6°) within [startMs, endMs].
 * Returning false over a 24h window identifies continuous polar day/night without twilight crossing.
 */
export function hasTwilightCycleInRange(
  startMs: number,
  endMs: number,
  sunAltitudeAt: (timestampMs: number) => number,
): boolean {
  if (endMs <= startMs) return false;
  let prevMs = startMs;
  let prevAlt = sunAltitudeAt(startMs);
  let sawBelow = prevAlt < DAWN_SUN_ALTITUDE_DEG;
  let sawAtOrAbove = prevAlt >= DAWN_SUN_ALTITUDE_DEG;
  while (prevMs < endMs) {
    const nextMs = Math.min(endMs, prevMs + DAWN_COARSE_STEP_MS);
    const nextAlt = sunAltitudeAt(nextMs);
    if (nextAlt < DAWN_SUN_ALTITUDE_DEG) sawBelow = true;
    else sawAtOrAbove = true;
    if (sawBelow && sawAtOrAbove) return true;
    const nearThreshold =
      Math.min(Math.abs(prevAlt - DAWN_SUN_ALTITUDE_DEG), Math.abs(nextAlt - DAWN_SUN_ALTITUDE_DEG)) < DAWN_REFINE_MARGIN_DEG;
    if (nearThreshold) {
      let finePrevMs = prevMs;
      let finePrevAlt = prevAlt;
      while (finePrevMs < nextMs) {
        const fineNextMs = Math.min(nextMs, finePrevMs + DAWN_FINE_STEP_MS);
        const fineNextAlt = fineNextMs === nextMs ? nextAlt : sunAltitudeAt(fineNextMs);
        if (fineNextAlt < DAWN_SUN_ALTITUDE_DEG) sawBelow = true;
        else sawAtOrAbove = true;
        if (sawBelow && sawAtOrAbove) return true;
        if (
          finePrevAlt >= DAWN_SUN_ALTITUDE_DEG &&
          fineNextAlt >= DAWN_SUN_ALTITUDE_DEG &&
          Math.min(finePrevAlt, fineNextAlt) < DAWN_SUN_ALTITUDE_DEG + DAWN_GRAZING_MARGIN_DEG
        ) {
          if (refineSegmentExtremum(finePrevMs, fineNextMs, sunAltitudeAt, true) < DAWN_SUN_ALTITUDE_DEG) {
            return true;
          }
        } else if (
          finePrevAlt < DAWN_SUN_ALTITUDE_DEG &&
          fineNextAlt < DAWN_SUN_ALTITUDE_DEG &&
          Math.max(finePrevAlt, fineNextAlt) > DAWN_SUN_ALTITUDE_DEG - DAWN_GRAZING_MARGIN_DEG
        ) {
          if (refineSegmentExtremum(finePrevMs, fineNextMs, sunAltitudeAt, false) >= DAWN_SUN_ALTITUDE_DEG) {
            return true;
          }
        }
        finePrevMs = fineNextMs;
        finePrevAlt = fineNextAlt;
      }
    }
    prevMs = nextMs;
    prevAlt = nextAlt;
  }
  return sawBelow && sawAtOrAbove;
}

/** Check whether the observer's sky crosses civil dawn (-6° upward) within the next 24 hours. */
export function hasDawnCrossingInDay(
  startMs: number,
  sunAltitudeAt: (timestampMs: number) => number,
): boolean {
  return hasDawnCrossingInRange(startMs, startMs + DAY_MS, sunAltitudeAt);
}

export interface TrailDawnTracker {
  polarExposureMs: number;
  lastPolarCheckVirtualMs: number | null;
}

export function createTrailDawnTracker(): TrailDawnTracker {
  return { polarExposureMs: 0, lastPolarCheckVirtualMs: null };
}

/**
 * Advance dawn detection over [rangeStartMs, rangeEndMs].
 * Unlocks immediately on any real upward -6° crossing; if no twilight cycle exists
 * for 6 cumulative virtual hours and the upcoming 24h remain polar, unlocks via fallback.
 */
export function advanceTrailDawnTracker(
  tracker: TrailDawnTracker,
  rangeStartMs: number,
  rangeEndMs: number,
  sunAltitudeAt: (timestampMs: number) => number,
): boolean {
  if (rangeEndMs <= rangeStartMs) return false;
  if (hasDawnCrossingInRange(rangeStartMs, rangeEndMs, sunAltitudeAt)) {
    return true;
  }
  if (hasTwilightCycleInRange(rangeStartMs, rangeEndMs, sunAltitudeAt)) {
    // Crossed dusk into darkness (or twilight); polar exposure accumulates only after leaving twilight.
    tracker.polarExposureMs = 0;
    tracker.lastPolarCheckVirtualMs = null;
    return false;
  }
  tracker.polarExposureMs += rangeEndMs - rangeStartMs;
  if (
    tracker.polarExposureMs >= DAWN_FALLBACK_MS &&
    (tracker.lastPolarCheckVirtualMs === null || rangeEndMs - tracker.lastPolarCheckVirtualMs >= 30 * 60 * 1000)
  ) {
    tracker.lastPolarCheckVirtualMs = rangeEndMs;
    if (!hasTwilightCycleInRange(rangeEndMs, rangeEndMs + DAY_MS, sunAltitudeAt)) {
      return true;
    }
  }
  return false;
}

/** Southern-hemisphere visitors see the southern celestial pole projected inside their viewport. */
export function isSouthPoleTrailView(
  latitude: number,
  camera: Camera | null,
): boolean {
  if (latitude >= 0 || !camera) return false;
  const projected = projectSkyDirection(horizonToVector(-latitude, 180), camera);
  return projected !== null &&
    projected.x >= 0 && projected.x <= camera.width &&
    projected.y >= 0 && projected.y <= camera.height;
}

/** Confirmed bites, settled looks, and sky discoveries award their own achievements. */
export function evaluateAchievements(event: AchievementEvent, unlocked: readonly AchievementId[]): AchievementId[] {
  return ACHIEVEMENTS.filter(a => {
    if (unlocked.includes(a.id)) return false;
    if (event.type === 'look') {
      return a.type === 'directions' && CAMPFIRE_DIRECTIONS.every(facing => event.directions.includes(facing));
    }
    if (event.type === 'polaris') {
      return a.type === 'polaris' && event.found;
    }
    if (event.type === 'dawn') {
      return a.type === 'dawn' && event.reachedDawn;
    }
    if (event.type === 'constellations') {
      return a.type === 'constellations' && event.constellationCount >= CONSTELLATION_DISCOVERY_COUNT;
    }
    if (a.type === 'quantity') return event.eaten === a.milestone;
    if (a.type === 'starlight') return isStarlit(event.outcome);
    return a.type === 'fireball' && event.outcome === 'fireball' && event.meteorReleased === true;
  }).sort((a, b) => a.order - b.order).map(a => a.id);
}
