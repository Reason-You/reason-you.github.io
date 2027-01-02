import { Body, Equator, Horizon, Observer, Rotation_EQJ_EQD, RotationMatrix } from "astronomy-engine";
import { getCatalog, Star } from "./catalog";
import { ObserverSpec, SKY_DAYTIME_VISIBILITY } from "./constants";
import { LightPollution } from "./lightPollution";
import { CONSTELLATION_VERTICES } from "./constellations";
import { horizonToVector, type SkyDirectionVector } from "./projection";

export interface SkyStar extends Star {
  /** Degrees clockwise from north, as seen by the observer. */
  azimuth: number;
  /** Degrees above the horizon (refraction corrected). */
  altitude: number;
}

const snapshotDirections = new WeakMap<SkyStar, SkyDirectionVector>();

/** A snapshot star keeps the same local direction as the visitor pans or advances its camera. */
export function skyStarDirection(star: SkyStar): SkyDirectionVector {
  let direction = snapshotDirections.get(star);
  if (!direction) {
    direction = horizonToVector(star.altitude, star.azimuth);
    snapshotDirections.set(star, direction);
  }
  return direction;
}

export interface SkySnapshot {
  /** Instant the snapshot was computed for. */
  date: Date;
  /** Observer used for the computation. */
  observer: ObserverSpec;
  /** Light pollution model in effect. */
  pollution: LightPollution;
  /** The city visibility limit at this site when comparing Shanghai with an ideal dark sky. */
  cityLimitingMagnitude?: number;
  /** Solar altitude in degrees (refraction corrected). */
  sunAltitude: number;
  /**
   * Continuous "how dark is it" factor in [0, 1]:
   * 0 = broad daylight, 1 = astronomical night. Used for the horizon glow.
   */
  twilight: number;
  /**
   * Star visibility for the renderer. Same as `twilight` at night, but never
   * drops below `SKY_DAYTIME_VISIBILITY`, so the real star field stays visible
   * (fainter) in daylight as well.
   */
  visibility: number;
  /** Stars that pass the light-pollution magnitude cut and are above the horizon. */
  stars: SkyStar[];
  /** All catalog stars that pass the magnitude cut across the full celestial sphere. */
  celestialStars: SkyStar[];
  /** Complete constellation vertices, including faint stars and points beyond the horizon. */
  constellationStars: SkyStar[];
}

export interface SkyComputation {
  /** Continue the calculation for at most one small main-thread time slice. */
  runFor(budgetMs: number): SkySnapshot | null;
}

const DEG = Math.PI / 180;
const HOUR = Math.PI / 12;

/** Apparent altitude using the same observer, epoch and refraction as the star renderer. */
export function getBodyAltitude(
  body: Body, date: Date, observer: Pick<ObserverSpec, 'latitude' | 'longitude'>,
): number {
  const location = new Observer(observer.latitude, observer.longitude, 10);
  const equator = Equator(body, date, location, true, true);
  return Horizon(date, location, equator.ra, equator.dec, 'normal').altitude;
}

/** Geometric solar altitude (no atmospheric refraction), matching the USNO civil twilight definition (-6 deg). */
export function getGeometricSunAltitude(
  date: Date, observer: Pick<ObserverSpec, 'latitude' | 'longitude'>,
): number {
  const location = new Observer(observer.latitude, observer.longitude, 10);
  const equator = Equator(Body.Sun, date, location, true, true);
  return Horizon(date, location, equator.ra, equator.dec).altitude;
}

/** Convert HYG's J2000 coordinates to the true equator and equinox of date. */
function equatorOfDate(ra: number, dec: number, rotation: RotationMatrix): { ra: number; dec: number } {
  const decRad = dec * DEG;
  const raRad = ra * HOUR;
  const cosDec = Math.cos(decRad);
  const x = cosDec * Math.cos(raRad);
  const y = cosDec * Math.sin(raRad);
  const z = Math.sin(decRad);
  const m = rotation.rot;
  const rx = m[0][0] * x + m[1][0] * y + m[2][0] * z;
  const ry = m[0][1] * x + m[1][1] * y + m[2][1] * z;
  const rz = m[0][2] * x + m[1][2] * y + m[2][2] * z;
  const ofDateRa = Math.atan2(ry, rx) / HOUR;

  return {
    ra: ofDateRa < 0 ? ofDateRa + 24 : ofDateRa,
    dec: Math.atan2(rz, Math.hypot(rx, ry)) / DEG,
  };
}

/**
 * Smooth 0..1 ramp between two thresholds (used for twilight).
 */
function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/**
 * Continuous darkness factor from the solar altitude.
 * Sun above the horizon => 0 (stars gone), below -16 deg => full night.
 */
export function twilightFactor(sunAltitude: number): number {
  if (!Number.isFinite(sunAltitude)) return 0;
  if (sunAltitude >= 0) return 0;
  // Civil twilight (0 .. -6) brings out only the brightest stars, so ramp slowly.
  const civil = smoothstep(0, -6, sunAltitude) * 0.35;
  const nautical = smoothstep(-6, -12, sunAltitude) * 0.35;
  const astronomical = smoothstep(-12, -16, sunAltitude) * 0.3;
  return Math.min(1, civil + nautical + astronomical);
}

/** Solar altitude, twilight factor and star visibility for an instant and observer. */
export function solarSkyState(
  date: Date,
  observer: Pick<ObserverSpec, "latitude" | "longitude">
): { sunAltitude: number; twilight: number; visibility: number } {
  const sunAltitude = getBodyAltitude(Body.Sun, date, observer);
  const twilight = twilightFactor(sunAltitude);
  const visibility = Math.max(SKY_DAYTIME_VISIBILITY, twilight);
  return { sunAltitude, twilight, visibility };
}

/** Prepare the same sky calculation as computeSky, with an optional per-frame budget. */
export function createSkyComputation(
  date: Date,
  observer: ObserverSpec,
  pollution: LightPollution
): SkyComputation {
  const geoObserver = new Observer(observer.latitude, observer.longitude, 10);
  const { sunAltitude, twilight, visibility } = solarSkyState(date, observer);
  const rotation = Rotation_EQJ_EQD(date);
  const positions = new Map<number, SkyStar>();
  const atHorizon = (star: Star): SkyStar => {
    const existing = positions.get(star.id);
    if (existing) return existing;
    const ofDate = equatorOfDate(star.ra, star.dec, rotation);
    const horizon = Horizon(date, geoObserver, ofDate.ra, ofDate.dec, "normal");
    const position = { ...star, azimuth: horizon.azimuth, altitude: horizon.altitude };
    positions.set(star.id, position);
    return position;
  };
  const stars: SkyStar[] = [];
  const celestialStars: SkyStar[] = [];
  const constellationStars: SkyStar[] = [];
  const catalog = getCatalog();
  let catalogIndex = 0;
  let constellationIndex = 0;
  let complete: SkySnapshot | null = null;

  return {
    runFor(budgetMs: number): SkySnapshot | null {
      if (complete) return complete;
      const started = performance.now();
      let batch = 0;
      while (catalogIndex < catalog.length) {
        const star = catalog[catalogIndex++];
        if (star.mag <= pollution.limitingMagnitude) {
          const position = atHorizon(star);
          celestialStars.push(position);
          if (position.altitude >= -2) stars.push(position);
        }
        batch += 1;
        if (batch % 16 === 0 && performance.now() - started >= budgetMs) return null;
      }
      while (constellationIndex < CONSTELLATION_VERTICES.length) {
        constellationStars.push(atHorizon(CONSTELLATION_VERTICES[constellationIndex++]));
        batch += 1;
        if (batch % 16 === 0 && performance.now() - started >= budgetMs) return null;
      }
      complete = {
        date,
        observer,
        pollution,
        sunAltitude,
        twilight,
        visibility,
        stars,
        celestialStars,
        constellationStars,
      };
      return complete;
    },
  };
}

/**
 * Compute one static snapshot of the sky: sun altitude plus the horizontal
 * coordinates of every catalog star worth drawing.
 *
 * This is the only place that does astronomy; it is intentionally called a few
 * times per hour, never per animation frame.
 */
export function computeSky(
  date: Date,
  observer: ObserverSpec,
  pollution: LightPollution
): SkySnapshot {
  return createSkyComputation(date, observer, pollution).runFor(Infinity)!;
}
