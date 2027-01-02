import { cardinalFacing, SKY_DIRECTIONS, type SkyFacing } from '../sky/look-up';
import type { ConfirmedMarshmallow } from './evaluate';
import { canHaveSpecialOutcome, isStarlit, roastTimings, sampleMarshmallowOutcome, type MarshmallowOrigin, type MarshmallowOutcome } from './marshmallow';

export type MarshmallowPhase = 'idle' | 'entering' | 'roasting' | 'ready' | 'eating' | 'retreat';
export const OBSERVATION_DWELL_MS = 700;
export const FIREBALL_PITY_TARGETS = [6, 7, 8] as const;

export function sampleFireballPityTarget(roll: number): 6 | 7 | 8 {
  const clamped = Math.min(0.999999, Math.max(0, Number.isFinite(roll) ? roll : 0.5));
  return FIREBALL_PITY_TARGETS[Math.floor(clamped * FIREBALL_PITY_TARGETS.length)];
}

/** A settled look belongs to a cardinal direction, below the zenith viewing region. */
export function observationFacing(view: { azimuth: number; altitude: number }): SkyFacing | null {
  if (view.altitude >= 80) return null;
  const azimuth = ((view.azimuth % 360) + 360) % 360;
  const facing = cardinalFacing(azimuth);
  const difference = Math.abs(((azimuth - SKY_DIRECTIONS[facing].azimuth + 540) % 360) - 180);
  return difference <= 22.5 ? facing : null;
}

export interface CampfireSession {
  fireOn: boolean;
  phase: MarshmallowPhase;
  round: number;
  eaten: number;
  starlightSeen: boolean;
  fireballSeen: boolean;
  fireballRetryPending: boolean;
  fireballPityTarget: 6 | 7 | 8 | null;
  directions: readonly SkyFacing[];
  outcome: MarshmallowOutcome;
  timings: ReturnType<typeof roastTimings>;
  biteOrigin: MarshmallowOrigin | null;
  confirmed: boolean;
  completion: ConfirmedMarshmallow | null;
}

export const INITIAL_CAMPFIRE: CampfireSession = {
  fireOn: false,
  phase: 'idle',
  round: 0,
  eaten: 0,
  starlightSeen: false,
  fireballSeen: false,
  fireballRetryPending: false,
  fireballPityTarget: null,
  directions: [],
  outcome: 'normal',
  timings: roastTimings(0),
  biteOrigin: null,
  confirmed: false,
  completion: null,
};

export type CampfireAction =
  | { type: 'toggle' }
  | { type: 'enter' }
  | { type: 'roast'; roll: number; pityRoll?: number; wishUnlocked?: boolean }
  | { type: 'ready' }
  | { type: 'look'; facing: SkyFacing }
  | { type: 'eat'; origin?: MarshmallowOrigin | null }
  | { type: 'confirm' }
  | { type: 'starlight-missed' }
  | { type: 'fireball-missed' }
  | { type: 'idle' };

/** The visit owns the count and early-starlight/fireball guarantees; each ignition owns its direction set. */
export function campfireReducer(state: CampfireSession, action: CampfireAction): CampfireSession {
  if (action.type === 'toggle') {
    const fireOn = !state.fireOn;
    return {
      ...INITIAL_CAMPFIRE,
      round: state.round,
      eaten: state.eaten,
      starlightSeen: state.starlightSeen,
      fireballSeen: state.fireballSeen,
      fireballRetryPending: state.fireballRetryPending,
      fireballPityTarget: state.fireballPityTarget,
      timings: roastTimings(state.eaten),
      fireOn,
      phase: !fireOn && state.phase !== 'idle' ? 'retreat' : 'idle',
    };
  }
  if (action.type === 'starlight-missed') {
    return state.starlightSeen ? { ...state, starlightSeen: false } : state;
  }
  if (action.type === 'fireball-missed') {
    return state.fireballSeen || !state.fireballRetryPending
      ? { ...state, fireballSeen: false, fireballRetryPending: true }
      : state;
  }
  if (!state.fireOn) {
    return action.type === 'idle' && state.phase === 'retreat' ? { ...state, phase: 'idle' } : state;
  }
  if (action.type === 'look') {
    return state.directions.includes(action.facing) ? state : { ...state, directions: [...state.directions, action.facing] };
  }
  if (action.type === 'enter' && (state.phase === 'idle' || (state.phase === 'eating' && state.confirmed))) {
    return {
      ...state,
      phase: 'entering',
      round: state.round + 1,
      outcome: 'normal',
      timings: roastTimings(state.eaten),
      biteOrigin: null,
      confirmed: false,
    };
  }
  if (action.type === 'roast' && state.phase === 'entering') {
    const nextNumber = state.eaten + 1;
    const sampled = sampleMarshmallowOutcome(nextNumber, action.roll);
    const fireballPityTarget = state.fireballPityTarget ?? sampleFireballPityTarget(action.pityRoll ?? 0.5);
    const needsFireballPity = !action.wishUnlocked && !state.fireballSeen &&
      (state.fireballRetryPending || nextNumber >= fireballPityTarget) && canHaveSpecialOutcome(nextNumber);
    // Guarantee visitors witness starlight by bite 3, and first-time visitors
    // witness a rare fireball in bites 6–8 (retrying on the next eligible bite if missed).
    const outcome: MarshmallowOutcome = needsFireballPity
      ? 'fireball'
      : (!state.starlightSeen && nextNumber >= 3 && canHaveSpecialOutcome(nextNumber) && sampled !== 'fireball'
          ? 'starlit'
          : sampled);
    return { ...state, phase: 'roasting', outcome, fireballPityTarget };
  }
  if (action.type === 'ready' && state.phase === 'roasting') return { ...state, phase: 'ready' };
  if (action.type === 'eat' && state.phase === 'ready') {
    return { ...state, phase: 'eating', biteOrigin: action.origin ?? null };
  }
  if (action.type === 'confirm' && state.phase === 'eating' && !state.confirmed) {
    const eaten = state.eaten + 1;
    return {
      ...state,
      eaten,
      starlightSeen: state.starlightSeen || isStarlit(state.outcome),
      fireballSeen: state.fireballSeen || state.outcome === 'fireball',
      fireballRetryPending: state.outcome === 'fireball' ? false : state.fireballRetryPending,
      confirmed: true,
      completion: { type: 'marshmallow', eaten, outcome: state.outcome, origin: state.biteOrigin },
    };
  }
  return state;
}
