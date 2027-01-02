'use client';

import { Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import { Check, Grid2X2 } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import MeteorBackground from '@/components/ui/MeteorBackground';
import { selectSkyPollution, useSkyStore } from '@/lib/stores/skyStore';
import { useLabelStore } from '@/lib/stores/labelStore';
import { useAchievementStore } from '@/lib/stores/achievementStore';
import {
  ACHIEVEMENTS,
  CONSTELLATION_DISCOVERY_COUNT,
  POLARIS_HIP,
  POLARIS_HYG_ID,
} from '@/lib/achievements/definitions';
import {
  advanceTrailDawnTracker,
  countPinnedConstellations,
  createTrailDawnTracker,
  isSouthPoleTrailView,
  type AchievementEvent,
} from '@/lib/achievements/evaluate';
import Campfire from './Campfire';
import CampfireLog from './CampfireLog';
import ConstellationPreview from './ConstellationPreview';
import StarLabels from './StarLabels';
import { useSkyDirection } from './SkyDirection';
import { resolveTheme, useThemeStore } from '@/lib/stores/themeStore';
import { computeSky, createSkyComputation, getGeometricSunAltitude, solarSkyState, type SkySnapshot } from '@/lib/sky/astro';
import type { LightPollution } from '@/lib/sky/lightPollution';
import { createCamera, projectSkyDirection, unprojectSkyPoint, type Camera, type SkyDirectionVector } from '@/lib/sky/projection';
import { drawSky, projectSkyStars, trailHeadPoint, type RenderedStar } from '@/lib/sky/renderer';
import { MOBILE_BREAKPOINT_PX, SKY_CENTER_Y, SKY_UPDATE_INTERVAL_MS, SKY_VIEW } from '@/lib/sky/constants';
import {
  NIGHT_DEMO_HOLD_MS, NIGHT_TAP_THRESHOLD_MS, SPEED_START, SPEED_MAX, TRAIL_HOLD_MS, TRAIL_FADE_MS,
  TrailBuffer, cameraAtOffset, formatOffset, snapshotAtOffset, speedMultiplier, virtualElapsedMs, zenithAtOffset,
} from '@/lib/sky/star-trails';
import TrailControls, { type ActiveShowerHud } from './TrailControls';
import { SHANGHAI_TIME_ZONE } from '@/lib/sky/time';
import {
  createCompletionCelebrationBurst,
  createStaticRadiantChart,
  formatShowerPreviewLabel,
  generateMeteorShowerSchedule,
  radiantHorizontalAt,
  selectNextAnnualShower,
  selectNextMeteorShower,
  type MeteorShowerPlan,
  type ScheduledShowerMeteor,
} from '@/lib/sky/meteor-shower';
import { drawMeteorShowerFrame, interpolateSkyView } from '@/lib/sky/meteor-shower-renderer';
import SkyGuides from './SkyGuides';
import SkyViewControls from './SkyViewControls';
import { SkyHintsProvider, useSkyHints } from './SkyHints';
import { drawSkyGuides } from '@/lib/sky/guides';
import { horizonScreenY, projectCampfire } from '@/lib/sky/ground';
import { drawGround } from '@/lib/sky/ground-renderer';
import { CONSTELLATIONS, constellationForStarId, constellationHitTargets, projectConstellation, readConstellationPreview } from '@/lib/sky/constellations';
import {
  createLookUpCamera, directionName, dragSkyView, hitTestNamedStar, hitTestStar, interactiveStars,
  LOOK_UP_HIT_RADIUS, LOOK_UP_NAMED_SNAP_RADIUS, type InteractiveStar, type SkyView,
} from '@/lib/sky/look-up';

interface SkyFrame {
  camera: Camera;
  snapshot: SkySnapshot;
  horizon: readonly number[];
  rendered: RenderedStar[];
  stars: InteractiveStar[];
  groundY: number;
}

const PAN_FRAME_BUDGET_MS = 1000 / 50;
const SLOWER_PAN_FRAME_MS = 1000 / 30;
const SLOW_PAN_FRAMES = 3;

interface RetainedTrailFrame {
  camera: Camera;
  isDark: boolean;
  maxMagnitude: number;
}

interface ActiveShowerState {
  mode: 'shower' | 'burst';
  raf: number;
  plan: MeteorShowerPlan | null;
  nextPlan: MeteorShowerPlan | null;
  hostConstellation: typeof CONSTELLATIONS[number] | null;
  observer: SkySnapshot['observer'];
  baseSnapshot: SkySnapshot | null;
  meteors: ScheduledShowerMeteor[];
  panStartTs: number | null;
  panDurationMs: number;
  panFromView: SkyView;
  panCancelled: boolean;
  playStartTs: number | null;
  lastVirtualMs: number;
  totalEndSec: number;
  staticMode: boolean;
  settled: boolean;
  pendingTimeCommit: boolean;
  visibleMeteorIds: Set<number>;
  onVisibilityChange: (() => void) | null;
}

function SkyHintActionsBridge({
  actionsRef,
}: {
  actionsRef: { current: { trailDemoCompleted: (night: boolean) => void; exploreCompleted: () => void } };
}) {
  const { trailDemoCompleted, exploreCompleted } = useSkyHints();
  actionsRef.current = { trailDemoCompleted, exploreCompleted };
  return null;
}

export default function LookUpSky() {
  const skyRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const groundCanvasRef = useRef<HTMLCanvasElement>(null);
  const directionLayerRef = useRef<HTMLDivElement>(null);
  const previousLayerRef = useRef<HTMLDivElement>(null);
  const { facing, view, setView, fitViewport } = useSkyDirection();
  const [skySize, setSkySize] = useState<{ width: number; height: number } | null>(null);
  const localCamera = useMemo(() => skySize
    ? createLookUpCamera(skySize.width, skySize.height, view) : null, [skySize, view]);
  const facingRef = useRef(facing);
  const viewRef = useRef(view);
  const reprojectRef = useRef<() => void>(() => {});
  const skyRectRef = useRef<{ left: number; top: number; width: number; height: number } | null>(null);
  const snapshotRef = useRef<SkySnapshot | null>(null);
  const starsRef = useRef<InteractiveStar[]>([]);
  const previewStarsRef = useRef<RenderedStar[]>([]);
  const visibleStarsRef = useRef<RenderedStar[]>([]);
  const pointerStarRef = useRef<number | null>(null);
  const suppressedStarRef = useRef<number | null>(null);
  const previousPinCount = useRef(0);
  const renderRef = useRef<() => void>(() => {});
  const theme = useThemeStore((state) => state.theme);
  const isDark = resolveTheme(theme) === 'dark';
  const isDarkRef = useRef(isDark);
  const groundColorRef = useRef(isDark ? '#0f172a' : '#fefffe');
  const observer = useSkyStore(useShallow((state) => state.observer));
  const previousObserverRef = useRef(observer);
  const pollution = useSkyStore(selectSkyPollution);
  const skyLookMode = useSkyStore(state => state.skyLookMode);
  const previousLookMode = useRef(skyLookMode);
  const cityLimit = useSkyStore(state => state.skyLookMode === 'ideal' ? state.pollution.limitingMagnitude : undefined);
  const pollutionRef = useRef(pollution);
  const dateOverride = useSkyStore((state) => state.dateOverride);
  const destination = useSkyStore((state) => state.destination);
  const detailsOpen = useSkyStore((state) => state.detailsOpen);
  const backToLive = useSkyStore(state => state.backToLive);
  const setShowerTime = useSkyStore(state => state.setShowerTime);
  const setSnapshotDate = useSkyStore((state) => state.setSnapshotDate);
  const unlockedCount = useAchievementStore(state => Object.keys(state.record.unlocked).length);
  const achievementsHydrated = useAchievementStore(state => state.hydrated);
  const [frame, setFrame] = useState<SkyFrame | null>(null);
  const [guidesOpen, setGuidesOpen] = useState(false);
  const [logOpen, setLogOpen] = useState(false);
  const [showerHud, setShowerHud] = useState<ActiveShowerHud | null>(null);
  const showerActive = showerHud !== null;
  const hintActionsRef = useRef<{ trailDemoCompleted: (night: boolean) => void; exploreCompleted: () => void }>({
    trailDemoCompleted: () => {},
    exploreCompleted: () => {},
  });
  const guidesOpenRef = useRef(false);
  const guidesCanvasRef = useRef<HTMLCanvasElement>(null);
  const guideFrameRef = useRef<{
    snapshot: SkySnapshot; camera: Camera; horizon?: readonly number[]; timestamp: number;
  } | null>(null);
  const guidePaintRef = useRef<{
    snapshot: SkySnapshot; camera: Camera | null; second: number; isDark: boolean;
  } | null>(null);
  const groundPaintRef = useRef<{
    camera: Camera; twilight: number; isDark: boolean; color: string;
  } | null>(null);
  const [hoveredId, setHoveredId] = useState<number | null>(null);
  const [hoveredPreviewId, setHoveredPreviewId] = useState<number | null>(null);
  const pinnedIds = useLabelStore((state) => state.pinnedIds);
  const pinnedConstellations = useLabelStore((state) => state.constellationIds);
  const togglePinned = useLabelStore((state) => state.toggle);
  const clearPinned = useLabelStore((state) => state.clearAll);
  const reconcilePinned = useLabelStore((state) => state.reconcile);
  const pointerDown = useRef<{
    id: number; x: number; y: number; view: SkyView; camera: Camera;
    dragging: boolean; latestView: SkyView;
    slowFrames: number[]; magnitudeLimit: number;
  } | null>(null);
  const draggingRef = useRef(false);
  const panRafRef = useRef(0);
  const starDetailLimitRef = useRef(Infinity);
  const starDetailTimerRef = useRef(0);
  const [dragging, setDragging] = useState(false);

  const restoreStarDetail = useCallback((delay = 320) => {
    window.clearTimeout(starDetailTimerRef.current);
    starDetailTimerRef.current = window.setTimeout(() => {
      starDetailTimerRef.current = 0;
      starDetailLimitRef.current = Infinity;
      if (!holdRef.current.active) renderRef.current();
    }, delay);
  }, []);

  const finishPan = useCallback((applyPending = true) => {
    const pointer = pointerDown.current;
    pointerDown.current = null;
    cancelAnimationFrame(panRafRef.current);
    panRafRef.current = 0;
    draggingRef.current = false;
    if (pointer?.dragging) {
      setDragging(false);
      const viewChanged = viewRef.current.azimuth !== pointer.latestView.azimuth ||
        viewRef.current.altitude !== pointer.latestView.altitude;
      if (applyPending) {
        viewRef.current = pointer.latestView;
        setView(pointer.latestView);
      }
      if (applyPending && viewChanged) reprojectRef.current();
      else renderRef.current();
    }
    if (pointer && skyRef.current?.hasPointerCapture(pointer.id)) skyRef.current.releasePointerCapture(pointer.id);
    if (applyPending && showerRef.current?.mode === 'shower' && showerRef.current.pendingTimeCommit) {
      showerRef.current.pendingTimeCommit = false;
      setShowerTime(showerRef.current.lastVirtualMs);
    }
    return Boolean(pointer?.dragging);
  }, [setShowerTime, setView]);

  // --- Time travel -----------------------------------------------------------
  // The sky is fast-forwarded by rotating the camera about the celestial pole
  // (see star-trails.ts); the sun and visibility follow the virtual time. While held,
  // the main canvas renders the rotating sky and a second additive canvas
  // accumulates star trails like a long exposure. The accumulated offset
  // persists after release; "now" returns the sky to the present.
  const trailCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const showerCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const showerRef = useRef<ActiveShowerState | null>(null);
  const prevUnlockedCountRef = useRef<number | null>(null);
  const pendingCelebrationBurstRef = useRef(false);
  const endHoldRef = useRef<(allowCoast?: boolean) => void>(() => {});
  const stopMeteorShowerRef = useRef<(commitTime?: boolean, commitMs?: number) => void>(() => {});
  const startCelebrationBurstRef = useRef<() => void>(() => {});
  const baseCameraRef = useRef<Camera | null>(null);
  const cameraRef = useRef<Camera | null>(null);
  const computeRef = useRef<() => void>(() => {});
  const recomputeSnapshotRef = useRef<() => void>(() => {});
  const prepareSkyRef = useRef<(
    target: LightPollution, cityLimitingMagnitude: number | undefined, onReady: () => void,
  ) => () => void>(() => () => {});
  const skyPreparationRef = useRef<object | null>(null);
  const lightingLayerRef = useRef<{ canvas: HTMLCanvasElement; fade?: Animation } | null>(null);
  const trailBufferRef = useRef(new TrailBuffer());
  const cancelTrailFadeRef = useRef<(() => void) | null>(null);
  const starHeadBlendRef = useRef(0);
  const trailPositionBlendRef = useRef(0);
  const trailHeadPositionsRef = useRef(new Map<number, RenderedStar['point']>());
  const trailHeadDirectionsRef = useRef<ReadonlyMap<number, SkyDirectionVector>>(new Map());
  const trailAnchorFrameRef = useRef<{
    camera: Camera; directions: ReadonlyMap<number, SkyDirectionVector>;
  } | null>(null);
  const trailHeadSettleRafRef = useRef(0);
  const retainedTrailFrameRef = useRef<RetainedTrailFrame | null>(null);
  const trailContextRef = useRef({ observer, dateOverride });
  const trailDiscoveryRef = useRef({
    lastVirtualMs: null as number | null,
    dawn: createTrailDawnTracker(),
  });
  const resetTrailDiscovery = useCallback(() => {
    const tracker = trailDiscoveryRef.current;
    tracker.lastVirtualMs = null;
    tracker.dawn = createTrailDawnTracker();
  }, []);
  const discoverSky = useCallback((event: AchievementEvent) => {
    const store = useAchievementStore.getState();
    const ids = store.discover(event);
    if (!ids.length) return;
    store.enqueueNotices(ids.map(id => ({ key: id, type: 'achievement' as const, id })));
  }, []);
  const evaluateTrailRange = useCallback((
    observerSpec: SkySnapshot['observer'],
    rangeStartMs: number,
    rangeEndMs: number,
  ) => {
    if (rangeEndMs <= rangeStartMs) return;
    const store = useAchievementStore.getState();
    store.hydrate();
    if (store.record.unlocked['until-the-stars-fade']) return;
    const sunAlt = (ms: number) => getGeometricSunAltitude(new Date(ms), observerSpec);
    if (advanceTrailDawnTracker(trailDiscoveryRef.current.dawn, rangeStartMs, rangeEndMs, sunAlt)) {
      discoverSky({ type: 'dawn', reachedDawn: true });
    }
  }, [discoverSky]);
  const evaluateTrailProgress = useCallback((
    base: SkySnapshot,
    virtualNowMs: number,
    virtualElapsedFromPress: number,
  ) => {
    const tracker = trailDiscoveryRef.current;
    if (tracker.lastVirtualMs !== null && virtualNowMs > tracker.lastVirtualMs) {
      evaluateTrailRange(base.observer, tracker.lastVirtualMs, virtualNowMs);
    }
    tracker.lastVirtualMs = virtualNowMs;

    if (virtualElapsedFromPress >= 15 * 60 * 1000 && isSouthPoleTrailView(base.observer.latitude, baseCameraRef.current)) {
      discoverSky({ type: 'polaris', found: true });
    }
  }, [discoverSky, evaluateTrailRange]);
  const redrawStarsRef = useRef<() => void>(() => {});
  const holdRef = useRef<{
    active: boolean;
    coasting: boolean;
    resumedFromCoast: boolean;
    raf: number;
    startTs: number;
    pressedAtStart: number;
    coastEndElapsedMs: number;
    wallPress: number;
    offsetAtStart: number;
    snapshotDate0: number;
    headBlendAtStart: number;
    positionBlendAtStart: number;
    lastShown: number;
    lastShownTs: number;
    onVisibilityChange: (() => void) | null;
  }>({
    active: false, coasting: false, resumedFromCoast: false, raf: 0, startTs: 0, pressedAtStart: 0, coastEndElapsedMs: 0,
    wallPress: 0, offsetAtStart: 0, snapshotDate0: 0,
    headBlendAtStart: 0, positionBlendAtStart: 0,
    lastShown: -1, lastShownTs: 0, onVisibilityChange: null,
  });
  const [timeTravel, setTimeTravel] = useState<{
    holding: boolean; coasting: boolean; speed: number | null; offsetLabel: string | null;
  }>({
    holding: false, coasting: false, speed: null, offsetLabel: null,
  });
  const [trailsActive, setTrailsActive] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(false);
  const reducedRef = useRef(false);

  const removeLightingLayer = useCallback(() => {
    const layer = lightingLayerRef.current;
    lightingLayerRef.current = null;
    layer?.fade?.cancel();
    layer?.canvas.remove();
  }, []);

  const revealLighting = useCallback(() => {
    const layer = lightingLayerRef.current;
    if (!layer || layer.fade) return;
    if (reducedRef.current) { removeLightingLayer(); return; }
    layer.fade = layer.canvas.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 240, easing: 'ease-out', fill: 'forwards' });
    layer.fade.onfinish = () => { if (lightingLayerRef.current === layer) removeLightingLayer(); };
  }, [removeLightingLayer]);

  const renderGuides = useCallback((snapshot: SkySnapshot, camera: Camera, horizon?: readonly number[], force = false, timestamp = snapshot.date.getTime()) => {
    const isDark = isDarkRef.current;
    guideFrameRef.current = { snapshot, camera, horizon, timestamp };
    if (!guidesOpenRef.current) return;
    const localCamera = baseCameraRef.current;
    const second = Math.floor(timestamp / 1000);
    const previous = guidePaintRef.current;
    if (!force && previous?.snapshot === snapshot && previous.camera === localCamera &&
        previous.second === second && previous.isDark === isDark) return;
    const ctx = guidesCanvasRef.current?.getContext('2d');
    if (ctx) {
      drawSkyGuides(ctx, snapshot.date, snapshot.observer, camera, { isDark, horizon });
      guidePaintRef.current = { snapshot, camera: localCamera, second, isDark };
    }
  }, []);

  const renderGround = useCallback((twilight: number) => {
    const camera = baseCameraRef.current;
    const ctx = groundCanvasRef.current?.getContext('2d');
    if (!camera || !ctx) return;
    const isDark = isDarkRef.current;
    const color = groundColorRef.current;
    const previous = groundPaintRef.current;
    if (previous?.camera === camera && previous.twilight === twilight && previous.isDark === isDark && previous.color === color) return;
    drawGround(ctx, camera, isDark, twilight, color);
    groundPaintRef.current = { camera, twilight, isDark, color };
  }, []);

  const refreshTrailAnchors = useCallback((camera: Camera, visible: readonly RenderedStar[]) => {
    const directions = trailHeadDirectionsRef.current;
    if (!directions.size) return;
    const previous = trailAnchorFrameRef.current;
    if (previous?.camera !== camera || previous.directions !== directions) {
      trailHeadPositionsRef.current = new Map();
      trailAnchorFrameRef.current = { camera, directions };
    }
    const positions = trailHeadPositionsRef.current;
    for (const { star } of visible) {
      if (positions.has(star.id)) continue;
      const direction = directions.get(star.id);
      if (!direction) continue;
      const point = projectSkyDirection(direction, camera);
      if (point) positions.set(star.id, point);
    }
  }, []);

  const renderRetainedTrails = useCallback(() => {
    const camera = baseCameraRef.current;
    const buffer = trailBufferRef.current;
    const previous = retainedTrailFrameRef.current;
    if (!camera || holdRef.current.active || (!buffer.hasTrails() && !previous)) return;
    const isDark = isDarkRef.current;
    const pan = pointerDown.current?.dragging ? pointerDown.current : null;
    const frame = previous?.camera === camera && previous.isDark === isDark ? previous : null;
    if (frame?.maxMagnitude === Infinity) return;
    if (frame && pan) return;
    const ctx = trailCanvasRef.current?.getContext('2d');
    if (!ctx) return;
    const style = { isDark, camera };
    if (!frame) {
      const limit = Math.min(previous?.maxMagnitude ?? Infinity, pan?.magnitudeLimit ?? Infinity);
      const complete = buffer.draw(ctx, style, limit);
      retainedTrailFrameRef.current = { ...style, maxMagnitude: complete ? Infinity : limit };
    }
  }, []);

  const clearTrails = useCallback((preserveLightingLayer = false) => {
    if (!preserveLightingLayer) removeLightingLayer();
    cancelAnimationFrame(trailHeadSettleRafRef.current);
    trailHeadSettleRafRef.current = 0;
    cancelTrailFadeRef.current?.();
    cancelTrailFadeRef.current = null;
    const trail = trailCanvasRef.current;
    const ctx = trail?.getContext('2d');
    if (trail && ctx) {
      ctx.clearRect(0, 0, trail.width, trail.height);
      trail.style.opacity = '1';
    }
    trailBufferRef.current.clear();
    starHeadBlendRef.current = 0;
    trailPositionBlendRef.current = 0;
    trailHeadPositionsRef.current = new Map();
    trailHeadDirectionsRef.current = new Map();
    retainedTrailFrameRef.current = null;
    setTrailsActive(false);
  }, [removeLightingLayer]);

  const fadeTrails = useCallback(() => {
    const trail = trailCanvasRef.current;
    const ctx = trail?.getContext('2d');
    if (!trail || !ctx) return;
    cancelTrailFadeRef.current?.();
    const duration = TRAIL_FADE_MS;
    let started = 0;
    const initialBlend = starHeadBlendRef.current;
    const initialPositionBlend = trailPositionBlendRef.current;
    let raf = 0;
    let clearTimer = 0;
    const cancel = () => {
      window.clearTimeout(holdTimer);
      window.clearTimeout(clearTimer);
      cancelAnimationFrame(raf);
    };
    const clear = () => {
      clearTrails();
      redrawStarsRef.current();
    };
    const tick = (now: number) => {
      const progress = Math.min(1, Math.max(0, (now - started) / duration));
      const remaining = 1 - progress * progress * (3 - 2 * progress);
      trail.style.opacity = `${remaining}`;
      starHeadBlendRef.current = initialBlend * remaining;
      trailPositionBlendRef.current = initialPositionBlend * remaining;
      redrawStarsRef.current();
      if (progress < 1) raf = requestAnimationFrame(tick);
      else clear();
    };
    const holdTimer = window.setTimeout(() => {
      started = performance.now();
      raf = requestAnimationFrame(tick);
      clearTimer = window.setTimeout(clear, duration + 700);
    }, TRAIL_HOLD_MS);
    cancelTrailFadeRef.current = cancel;
  }, [clearTrails]);

  const settleExposure = useCallback((rendered: RenderedStar[]) => {
    cancelAnimationFrame(trailHeadSettleRafRef.current);
    trailHeadSettleRafRef.current = 0;
    const camera = baseCameraRef.current;
    const directions = new Map(trailBufferRef.current.headDirections());
    trailHeadDirectionsRef.current = directions;
    if (camera && trailPositionBlendRef.current > 0 && rendered.length) {
      const starts = rendered.map(({ star, point }) => [star.id, unprojectSkyPoint(point, camera)] as const);
      const initial = new Map(directions);
      for (const [id, direction] of starts) initial.set(id, direction);
      trailHeadDirectionsRef.current = initial;
      const started = performance.now();
      const settle = (now: number) => {
        const progress = Math.min(1, (now - started) / 180);
        const blend = progress * progress * (3 - 2 * progress);
        const next = new Map(directions);
        if (progress < 1) {
          for (const [id, from] of starts) {
            const to = directions.get(id);
            if (!to) continue;
            const x = from[0] + (to[0] - from[0]) * blend;
            const y = from[1] + (to[1] - from[1]) * blend;
            const z = from[2] + (to[2] - from[2]) * blend;
            const length = Math.hypot(x, y, z);
            next.set(id, [x / length, y / length, z / length]);
          }
        }
        trailHeadDirectionsRef.current = next;
        renderRef.current();
        trailHeadSettleRafRef.current = progress < 1 ? requestAnimationFrame(settle) : 0;
      };
      trailHeadSettleRafRef.current = requestAnimationFrame(settle);
    }
    trailHeadPositionsRef.current = new Map(rendered.map(({ star, point }) => [star.id, point]));
    trailPositionBlendRef.current = 1;
    computeRef.current();
  }, []);

  const drawExposureFrame = useCallback((virtualElapsedFromPress: number) => {
    const base = snapshotRef.current;
    const baseCamera = baseCameraRef.current;
    const hold = holdRef.current;
    const ctx = canvasRef.current?.getContext('2d');
    const trailCtx = trailCanvasRef.current?.getContext('2d');
    if (!base || !baseCamera || !ctx || !trailCtx || !hold.active) return null;
    const virtualNowMs = hold.wallPress + hold.offsetAtStart + virtualElapsedFromPress;
    // Rotate relative to the snapshot's own epoch: correct no matter how stale
    // the last 1x recompute was when the button was pressed.
    const advanceMs = virtualNowMs - hold.snapshotDate0;
    if (advanceMs < 0) return null;
    const frame = snapshotAtOffset(base, baseCamera, advanceMs);
    const progress = Math.min(1, Math.max(0, (performance.now() - hold.startTs) / 180));
    starHeadBlendRef.current = hold.headBlendAtStart +
      (1 - hold.headBlendAtStart) * progress * progress * (3 - 2 * progress);
    trailPositionBlendRef.current = hold.positionBlendAtStart * (1 - progress * progress * (3 - 2 * progress));
    const style = {
      isDark: isDarkRef.current,
      mobile: frame.camera.width < MOBILE_BREAKPOINT_PX,
      presentation: 'look-up' as const,
      // Keep the below-horizon collar so trails cross the opaque ground edge.
      horizonY: Infinity,
      trailBlend: starHeadBlendRef.current,
      trailPositionBlend: trailPositionBlendRef.current,
      trailHeadPositions: trailHeadPositionsRef.current,
    };
    const rendered = drawSky(ctx, frame.snapshot, frame.camera, style);
    const exposed = trailPositionBlendRef.current > 0 ? rendered.map(entry => ({
      ...entry,
      point: trailHeadPoint(entry.point, trailHeadPositionsRef.current.get(entry.star.id), trailPositionBlendRef.current),
    })) : rendered;
    trailBufferRef.current.push(virtualNowMs, frame.snapshot.twilight);
    trailBufferRef.current.draw(trailCtx, { ...style, camera: baseCamera });
    renderGuides(base, frame.camera, zenithAtOffset(base.observer.latitude, advanceMs), false, virtualNowMs);
    renderGround(frame.snapshot.twilight);
    setSnapshotDate(virtualNowMs, virtualNowMs - (dateOverride ?? Date.now()));
    evaluateTrailProgress(base, virtualNowMs, virtualElapsedFromPress);
    return exposed;
  }, [dateOverride, evaluateTrailProgress, renderGuides, renderGround, setSnapshotDate]);

  const stopHold = useCallback(() => {
    const hold = holdRef.current;
    cancelAnimationFrame(hold.raf);
    hold.active = false;
    hold.coasting = false;
    hold.resumedFromCoast = false;
    hold.coastEndElapsedMs = 0;
    if (hold.onVisibilityChange) {
      document.removeEventListener('visibilitychange', hold.onVisibilityChange);
      hold.onVisibilityChange = null;
    }
  }, []);

  const settleHold = useCallback((elapsedHoldMs: number, demoCompleted = false) => {
    const hold = holdRef.current;
    if (!hold.active) return;
    const virtualMs = virtualElapsedMs(Math.max(0, elapsedHoldMs));
    const rendered = drawExposureFrame(virtualMs);
    stopHold();
    const offsetMs = hold.wallPress + hold.offsetAtStart + virtualMs - (dateOverride ?? Date.now());
    useSkyStore.getState().setTimeOffset(offsetMs);
    // The snapshot date carries the offset; heads follow the final trail frame
    // until the exposure fades back into the normal star presentation.
    settleExposure(rendered ?? []);
    setTimeTravel({
      holding: false,
      coasting: false,
      speed: null,
      offsetLabel: offsetMs ? formatOffset(offsetMs) : null,
    });
    fadeTrails();
    if (demoCompleted) hintActionsRef.current.trailDemoCompleted(true);
    if (pendingCelebrationBurstRef.current) {
      pendingCelebrationBurstRef.current = false;
      startCelebrationBurstRef.current();
    }
  }, [dateOverride, drawExposureFrame, fadeTrails, settleExposure, stopHold]);

  const endHold = useCallback((allowCoast = false) => {
    const hold = holdRef.current;
    if (!hold.active) return;
    const now = performance.now();
    const elapsed = Math.max(0, now - hold.startTs);
    const pressDuration = Math.max(0, now - hold.pressedAtStart);
    const currentSnapshot = snapshotRef.current;
    const liveSunAlt = currentSnapshot
      ? solarSkyState(new Date(hold.wallPress + hold.offsetAtStart + virtualElapsedMs(elapsed)), currentSnapshot.observer).sunAltitude
      : 0;
    const isNight = liveSunAlt <= -12;
    if (allowCoast && !hold.coasting && !hold.resumedFromCoast && !reducedRef.current && isNight &&
        pressDuration < NIGHT_TAP_THRESHOLD_MS && elapsed < NIGHT_DEMO_HOLD_MS) {
      hold.coasting = true;
      hold.coastEndElapsedMs = NIGHT_DEMO_HOLD_MS;
      setTimeTravel(state => ({ ...state, holding: false, coasting: true }));
      return;
    }
    settleHold(elapsed, false);
  }, [settleHold]);

  const finishHoldForLightingChange = useCallback(() => {
    const hold = holdRef.current;
    if (!hold.active) return;
    const virtualMs = virtualElapsedMs(performance.now() - hold.startTs);
    const timestamp = hold.wallPress + hold.offsetAtStart + virtualMs;
    const offsetMs = timestamp - (dateOverride ?? Date.now());
    const base = snapshotRef.current;
    if (base) {
      evaluateTrailProgress(base, timestamp, virtualMs);
    }
    stopHold();
    setSnapshotDate(timestamp, offsetMs);
    setTimeTravel({ holding: false, coasting: false, speed: null, offsetLabel: offsetMs ? formatOffset(offsetMs) : null });
    if (pendingCelebrationBurstRef.current) {
      pendingCelebrationBurstRef.current = false;
      startCelebrationBurstRef.current();
    }
  }, [dateOverride, evaluateTrailProgress, setSnapshotDate, stopHold]);

  // Reduced motion: one static, pre-computed hour of trails; a fade is the only motion.
  const staticExposure = useCallback(() => {
    recomputeSnapshotRef.current();
    const base = snapshotRef.current;
    const baseCamera = baseCameraRef.current;
    const trail = trailCanvasRef.current;
    const trailCtx = trail?.getContext('2d');
    const ctx = canvasRef.current?.getContext('2d');
    if (!base || !baseCamera || !trail || !trailCtx || !ctx) return;
    const totalMs = 60 * 60 * 1000;
    const steps = 20;
    const buffer = trailBufferRef.current;
    clearTrails();
    setTrailsActive(true);
    const startMs = base.date.getTime();
    const endMs = startMs + totalMs;
    buffer.begin(base, startMs);
    starHeadBlendRef.current = 1;
    for (let i = 1; i <= steps; i += 1) {
      const timestamp = startMs + totalMs * i / steps;
      const solar = solarSkyState(new Date(timestamp), base.observer);
      buffer.push(timestamp, solar.twilight);
    }
    evaluateTrailRange(base.observer, startMs, endMs);
    trailDiscoveryRef.current.lastVirtualMs = endMs;
    if (isSouthPoleTrailView(base.observer.latitude, baseCamera)) {
      discoverSky({ type: 'polaris', found: true });
    }
    buffer.draw(trailCtx, { isDark: isDarkRef.current, camera: baseCamera });
    const offsetMs = endMs - (dateOverride ?? Date.now());
    useSkyStore.getState().setTimeOffset(offsetMs);
    settleExposure([]);
    setTimeTravel({ holding: false, coasting: false, speed: null, offsetLabel: formatOffset(offsetMs) });
    fadeTrails();
  }, [clearTrails, dateOverride, discoverSky, evaluateTrailRange, fadeTrails, settleExposure]);

  const clearShowerCanvas = useCallback(() => {
    const showerCanvas = showerCanvasRef.current;
    const ctx = showerCanvas?.getContext('2d');
    if (showerCanvas && ctx) {
      const camera = baseCameraRef.current;
      ctx.clearRect(0, 0, camera?.width ?? showerCanvas.width, camera?.height ?? showerCanvas.height);
    }
  }, []);

  const drawStaticShower = useCallback(() => {
    const state = showerRef.current;
    const baseCamera = baseCameraRef.current;
    const ctx = canvasRef.current?.getContext('2d');
    const showerCtx = showerCanvasRef.current?.getContext('2d');
    if (
      !state ||
      state.mode !== 'shower' ||
      (!state.staticMode && !state.settled) ||
      !state.plan ||
      !state.baseSnapshot ||
      !baseCamera ||
      !ctx ||
      !showerCtx
    ) {
      return;
    }
    const advanceMs = state.lastVirtualMs - state.plan.startMs;
    const exposed = snapshotAtOffset(state.baseSnapshot, baseCamera, advanceMs);
    const horizon = zenithAtOffset(state.observer.latitude, advanceMs);
    const groundY = horizonScreenY(baseCamera);
    const style = {
      isDark: isDarkRef.current,
      mobile: exposed.camera.width < MOBILE_BREAKPOINT_PX,
      presentation: 'look-up' as const,
      horizonY: groundY,
    };
    drawSky(ctx, exposed.snapshot, exposed.camera, style);
    renderGuides(state.baseSnapshot, exposed.camera, horizon, false, state.lastVirtualMs);
    renderGround(exposed.snapshot.twilight);
    const rad = radiantHorizontalAt(state.plan.shower, new Date(state.lastVirtualMs), state.observer);
    const hostOverlay = state.hostConstellation
      ? {
          segments: projectConstellation(state.hostConstellation, state.baseSnapshot.constellationStars, exposed.camera, horizon),
          name: state.hostConstellation.name,
          alpha: state.staticMode ? 0.85 : 0.72,
        }
      : null;
    const prevVisibleCount = state.visibleMeteorIds.size;
    drawMeteorShowerFrame(showerCtx, {
      camera: baseCamera,
      isDark: isDarkRef.current,
      meteors: state.meteors,
      elapsedSec: state.staticMode ? 0 : state.totalEndSec + 5,
      radiant: { direction: rad.direction, label: `${state.plan.shower.name} radiant`, alpha: 1 },
      latitudeDeg: state.observer.latitude,
      playbackSpeed: state.plan.playbackSpeed,
      skyElapsedSec: state.plan.playbackSec,
      stackComposite: !state.staticMode,
      hostConstellation: hostOverlay,
      onMeteorDrawn: id => state.visibleMeteorIds.add(id),
      reducedStatic: state.staticMode,
    });
    const nextVisibleCount = state.visibleMeteorIds.size;
    if (state.settled && nextVisibleCount !== prevVisibleCount) {
      setShowerHud(current => (current && current.meteorCount !== nextVisibleCount ? { ...current, meteorCount: nextVisibleCount } : current));
    }
  }, [renderGround, renderGuides]);

  const stopMeteorShower = useCallback((commitTime = true, commitMs?: number) => {
    const current = showerRef.current;
    if (!current) return;
    cancelAnimationFrame(current.raf);
    if (current.onVisibilityChange) {
      document.removeEventListener('visibilitychange', current.onVisibilityChange);
    }
    showerRef.current = null;
    clearShowerCanvas();
    const wasShower = current.mode === 'shower';
    if (wasShower) setShowerHud(null);
    const targetMs = commitMs ?? current.lastVirtualMs;
    if (wasShower && commitTime && Number.isFinite(targetMs)) {
      const store = useSkyStore.getState();
      const sameDate = store.dateOverride === targetMs && store.timeOffsetMs === 0;
      setShowerTime(targetMs);
      if (sameDate) computeRef.current();
    } else if (wasShower) {
      renderRef.current();
    }
  }, [clearShowerCanvas, setShowerTime]);

  const startCelebrationBurst = useCallback(() => {
    if (reducedRef.current || showerRef.current?.mode === 'shower') return;
    const baseCamera = baseCameraRef.current;
    const showerCtx = showerCanvasRef.current?.getContext('2d');
    if (!baseCamera || !showerCtx) return;
    stopMeteorShower(false);
    const meteors = createCompletionCelebrationBurst(baseCamera);
    if (!meteors.length) return;
    const totalEndSec = meteors.reduce((max, m) => Math.max(max, m.spawnSec + m.durationSec), 2.5) + 0.2;
    const state: ActiveShowerState = {
      mode: 'burst',
      raf: 0,
      plan: null,
      nextPlan: null,
      hostConstellation: null,
      observer,
      baseSnapshot: null,
      meteors,
      panStartTs: null,
      panDurationMs: 0,
      panFromView: viewRef.current,
      panCancelled: true,
      playStartTs: null,
      lastVirtualMs: NaN,
      totalEndSec,
      staticMode: false,
      settled: false,
      pendingTimeCommit: false,
      visibleMeteorIds: new Set<number>(),
      onVisibilityChange: null,
    };
    showerRef.current = state;
    const step = (ts: number) => {
      if (showerRef.current !== state) return;
      if (state.playStartTs === null) state.playStartTs = ts;
      const elapsedSec = Math.max(0, (ts - state.playStartTs) / 1000);
      const liveCamera = baseCameraRef.current;
      const liveCtx = showerCanvasRef.current?.getContext('2d');
      if (!liveCamera || !liveCtx || elapsedSec >= state.totalEndSec) {
        stopMeteorShower(false);
        return;
      }
      drawMeteorShowerFrame(liveCtx, {
        camera: liveCamera,
        isDark: isDarkRef.current,
        meteors: state.meteors,
        elapsedSec,
        radiant: null,
      });
      state.raf = requestAnimationFrame(step);
    };
    state.onVisibilityChange = () => { if (document.hidden) stopMeteorShower(false); };
    document.addEventListener('visibilitychange', state.onVisibilityChange);
    state.raf = requestAnimationFrame(step);
  }, [observer, stopMeteorShower]);

  const nextShowerPlan = useMemo(() => {
    if (!logOpen || unlockedCount !== ACHIEVEMENTS.length) return null;
    const anchorMs = (dateOverride ?? Date.now()) + useSkyStore.getState().timeOffsetMs;
    return selectNextMeteorShower(observer, new Date(anchorMs));
  }, [logOpen, unlockedCount, observer, dateOverride]);

  const observationTimeZone = destination?.timeZone ?? (observer.source === 'default' ? SHANGHAI_TIME_ZONE : undefined);

  const showerPreviewLabel = useMemo(() => {
    if (!nextShowerPlan) return null;
    const anchorMs = (dateOverride ?? Date.now()) + useSkyStore.getState().timeOffsetMs;
    const previewMs = reducedMotion ? nextShowerPlan.startMs + nextShowerPlan.spanMs / 2 : nextShowerPlan.startMs;
    return formatShowerPreviewLabel(
      { shower: nextShowerPlan.shower, startMs: previewMs },
      new Date(anchorMs),
      observationTimeZone,
    );
  }, [nextShowerPlan, dateOverride, observationTimeZone, reducedMotion]);

  const startMeteorShower = useCallback((explicitPlan?: MeteorShowerPlan) => {
    const baseCamera = baseCameraRef.current;
    const ctx = canvasRef.current?.getContext('2d');
    const showerCtx = showerCanvasRef.current?.getContext('2d');
    if (!baseCamera || !ctx || !showerCtx) return;

    finishPan(false);
    stopHold();
    clearTrails();
    stopMeteorShower(false);
    clearPinned();
    setHoveredId(null);
    setHoveredPreviewId(null);
    setFrame(null);
    setTimeTravel({ holding: false, coasting: false, speed: null, offsetLabel: null });

    const anchorMs = (dateOverride ?? Date.now()) + useSkyStore.getState().timeOffsetMs;
    const plan = explicitPlan ?? nextShowerPlan ?? selectNextMeteorShower(observer, new Date(anchorMs));
    const nextPlan = selectNextAnnualShower(observer, plan);
    const hostConstellation = CONSTELLATIONS.find(c => c.id === plan.shower.constellationId) ?? null;
    const baseSnapshot = computeSky(new Date(plan.startMs), observer, pollutionRef.current);
    const storeState = useSkyStore.getState();
    if (storeState.skyLookMode === 'ideal') {
      baseSnapshot.cityLimitingMagnitude = storeState.pollution.limitingMagnitude;
    }
    snapshotRef.current = baseSnapshot;

    const targetCam = createLookUpCamera(baseCamera.width, baseCamera.height, plan.cameraView);
    const meteors = reducedRef.current
      ? createStaticRadiantChart(plan, targetCam)
      : generateMeteorShowerSchedule(plan, observer, pollutionRef.current.limitingMagnitude, targetCam);
    const maxEndSec = meteors.reduce((max, m) => {
      const flightEnd = m.spawnSec + m.durationSec;
      const trainEnd = m.trainDurationSec ? m.spawnSec + m.durationSec * 0.45 + m.trainDurationSec : 0;
      return Math.max(max, flightEnd, trainEnd);
    }, plan.playbackSec);
    const meteorCount = meteors.length;

    if (reducedRef.current) {
      const midMs = plan.startMs + plan.spanMs / 2;
      setShowerTime(midMs);
      viewRef.current = plan.cameraView;
      baseCameraRef.current = targetCam;
      cameraRef.current = targetCam;
      setView(plan.cameraView);
      showerRef.current = {
        mode: 'shower',
        raf: 0,
        plan,
        nextPlan,
        hostConstellation,
        observer,
        baseSnapshot,
        meteors,
        panStartTs: null,
        panDurationMs: 0,
        panFromView: plan.cameraView,
        panCancelled: true,
        playStartTs: 0,
        lastVirtualMs: midMs,
        totalEndSec: 0,
        staticMode: true,
        settled: false,
        pendingTimeCommit: false,
        visibleMeteorIds: new Set<number>(),
        onVisibilityChange: null,
      };
      setShowerHud({
        name: plan.shower.name,
        speed: plan.playbackSpeed,
        staticMode: true,
        settled: false,
        meteorCount,
        nextShowerName: nextPlan.shower.name,
      });
      setSnapshotDate(midMs, 0);
      drawStaticShower();
      return;
    }

    setShowerTime(plan.startMs);

    const state: ActiveShowerState = {
      mode: 'shower',
      raf: 0,
      plan,
      nextPlan,
      hostConstellation,
      observer,
      baseSnapshot,
      meteors,
      panStartTs: null,
      panDurationMs: 650,
      panFromView: viewRef.current,
      panCancelled: false,
      playStartTs: null,
      lastVirtualMs: plan.startMs,
      totalEndSec: maxEndSec + 0.3,
      staticMode: false,
      settled: false,
      pendingTimeCommit: false,
      visibleMeteorIds: new Set<number>(),
      onVisibilityChange: null,
    };
    showerRef.current = state;
    setShowerHud({
      name: plan.shower.name,
      speed: plan.playbackSpeed,
      staticMode: false,
      settled: false,
      meteorCount: 0,
      nextShowerName: nextPlan.shower.name,
    });
    setSnapshotDate(plan.startMs, 0);

    const step = (ts: number) => {
      if (showerRef.current !== state || !state.plan || !state.baseSnapshot) return;
      const liveObs = useSkyStore.getState().observer;
      if (
        liveObs.latitude !== state.observer.latitude ||
        liveObs.longitude !== state.observer.longitude ||
        liveObs.source !== state.observer.source
      ) {
        return;
      }
      const liveCanvasCtx = canvasRef.current?.getContext('2d');
      const liveShowerCtx = showerCanvasRef.current?.getContext('2d');
      const currentBaseCam = baseCameraRef.current;
      if (!liveCanvasCtx || !liveShowerCtx || !currentBaseCam) {
        stopMeteorShower(false);
        return;
      }

      if (state.playStartTs === null) {
        if (state.panStartTs === null) state.panStartTs = ts;
        if (!state.panCancelled) {
          const p = Math.min(1, Math.max(0, (ts - state.panStartTs) / state.panDurationMs));
          const ease = 1 - Math.pow(1 - p, 3);
          const nextView = interpolateSkyView(state.panFromView, state.plan.cameraView, ease);
          viewRef.current = nextView;
          baseCameraRef.current = createLookUpCamera(currentBaseCam.width, currentBaseCam.height, nextView);
          cameraRef.current = baseCameraRef.current;
          setView(nextView);
          if (p >= 1) state.playStartTs = ts;
        } else {
          state.playStartTs = ts;
        }

        const cam = baseCameraRef.current!;
        const horizon0 = zenithAtOffset(state.observer.latitude, 0);
        const groundY = horizonScreenY(cam);
        drawSky(liveCanvasCtx, state.baseSnapshot, cam, {
          isDark: isDarkRef.current,
          mobile: cam.width < MOBILE_BREAKPOINT_PX,
          presentation: 'look-up',
          horizonY: groundY,
        });
        renderGuides(state.baseSnapshot, cam, horizon0, false, state.plan.startMs);
        renderGround(state.baseSnapshot.twilight);
        const rad = radiantHorizontalAt(state.plan.shower, new Date(state.plan.startMs), state.observer);
        const panProgress = state.panCancelled ? 1 : Math.min(1, (ts - state.panStartTs) / state.panDurationMs);
        const introAlpha = Math.max(0, (panProgress - 0.45) / 0.55);
        const hostOverlay = state.hostConstellation && introAlpha > 0
          ? {
              segments: projectConstellation(state.hostConstellation, state.baseSnapshot.constellationStars, cam, horizon0),
              name: state.hostConstellation.name,
              alpha: introAlpha * 0.9,
            }
          : null;
        drawMeteorShowerFrame(liveShowerCtx, {
          camera: cam,
          isDark: isDarkRef.current,
          meteors: state.meteors,
          elapsedSec: -1,
          radiant: introAlpha > 0 ? { direction: rad.direction, label: `${state.plan.shower.name} radiant`, alpha: introAlpha } : null,
          hostConstellation: hostOverlay,
        });
        state.raf = requestAnimationFrame(step);
        return;
      }

      const elapsedSec = Math.max(0, (ts - state.playStartTs) / 1000);
      if (elapsedSec >= state.totalEndSec) {
        // Settle onto the completed composite star chart so the user can admire or drag it,
        // or hop directly to the next annual shower.
        state.raf = 0;
        state.settled = true;
        state.lastVirtualMs = state.plan.startMs + state.plan.spanMs;
        if (state.onVisibilityChange) {
          document.removeEventListener('visibilitychange', state.onVisibilityChange);
          state.onVisibilityChange = null;
        }
        drawStaticShower();
        const visibleCount = state.visibleMeteorIds.size;
        if (pointerDown.current) {
          state.pendingTimeCommit = true;
          setSnapshotDate(state.lastVirtualMs, state.lastVirtualMs - state.plan.startMs);
        } else {
          setShowerTime(state.lastVirtualMs);
          setSnapshotDate(state.lastVirtualMs, 0);
        }
        setShowerHud(current => current ? { ...current, settled: true, meteorCount: visibleCount } : current);
        return;
      }

      const clampedSec = Math.min(state.plan.playbackSec, elapsedSec);
      const advanceMs = clampedSec * state.plan.playbackSpeed * 1000;
      const virtualNowMs = state.plan.startMs + advanceMs;
      state.lastVirtualMs = virtualNowMs;

      const exposed = snapshotAtOffset(state.baseSnapshot, currentBaseCam, advanceMs);
      const horizon = zenithAtOffset(state.observer.latitude, advanceMs);
      const groundY = horizonScreenY(currentBaseCam);
      drawSky(liveCanvasCtx, exposed.snapshot, exposed.camera, {
        isDark: isDarkRef.current,
        mobile: exposed.camera.width < MOBILE_BREAKPOINT_PX,
        presentation: 'look-up',
        horizonY: groundY,
      });
      renderGuides(state.baseSnapshot, exposed.camera, horizon, false, virtualNowMs);
      renderGround(exposed.snapshot.twilight);
      setSnapshotDate(virtualNowMs, virtualNowMs - state.plan.startMs);

      // Act 1 host constellation holds softly during arrival, dims while meteors stack, then re-emerges as composite settles.
      const constAlpha = elapsedSec < 2.2
        ? 0.9
        : elapsedSec < 3.8
          ? 0.9 - ((elapsedSec - 2.2) / 1.6) * 0.72
          : elapsedSec > state.plan.playbackSec - 0.8
            ? 0.18 + Math.min(1, (elapsedSec - (state.plan.playbackSec - 0.8)) / 1.6) * 0.54
            : 0.18;
      const hostOverlay = state.hostConstellation
        ? {
            segments: projectConstellation(state.hostConstellation, state.baseSnapshot.constellationStars, exposed.camera, horizon),
            name: state.hostConstellation.name,
            alpha: constAlpha,
          }
        : null;

      const rad = radiantHorizontalAt(state.plan.shower, new Date(virtualNowMs), state.observer);
      drawMeteorShowerFrame(liveShowerCtx, {
        camera: currentBaseCam,
        isDark: isDarkRef.current,
        meteors: state.meteors,
        elapsedSec,
        radiant: { direction: rad.direction, label: `${state.plan.shower.name} radiant`, alpha: 1 },
        latitudeDeg: state.observer.latitude,
        playbackSpeed: state.plan.playbackSpeed,
        skyElapsedSec: clampedSec,
        stackComposite: true,
        hostConstellation: hostOverlay,
        onMeteorDrawn: id => state.visibleMeteorIds.add(id),
      });
      state.raf = requestAnimationFrame(step);
    };

    state.onVisibilityChange = () => { if (document.hidden && !state.settled) stopMeteorShower(true); };
    document.addEventListener('visibilitychange', state.onVisibilityChange);
    state.raf = requestAnimationFrame(step);
  }, [
    clearPinned, clearTrails, dateOverride, drawStaticShower, finishPan, nextShowerPlan,
    observer, renderGround, renderGuides, setShowerTime, setSnapshotDate, setView,
    stopHold, stopMeteorShower,
  ]);

  const advanceMeteorShower = useCallback(() => {
    const current = showerRef.current;
    if (!current || current.mode !== 'shower' || !current.plan) return;
    const nextPlan = current.nextPlan ?? selectNextAnnualShower(observer, current.plan);
    startMeteorShower(nextPlan);
  }, [observer, startMeteorShower]);

  endHoldRef.current = endHold;
  stopMeteorShowerRef.current = stopMeteorShower;
  startCelebrationBurstRef.current = startCelebrationBurst;

  useEffect(() => {
    if (!achievementsHydrated) return;
    const prev = prevUnlockedCountRef.current;
    prevUnlockedCountRef.current = unlockedCount;
    if (prev !== null && prev < ACHIEVEMENTS.length && unlockedCount === ACHIEVEMENTS.length) {
      if (holdRef.current.active) {
        pendingCelebrationBurstRef.current = true;
      } else {
        startCelebrationBurst();
      }
    }
  }, [achievementsHydrated, unlockedCount, startCelebrationBurst]);

  const startHold = useCallback((): boolean => {
    const hold = holdRef.current;
    if (draggingRef.current || skyPreparationRef.current) return false;
    if (showerRef.current?.mode === 'shower') stopMeteorShower(true);
    if (reducedRef.current) {
      if (hold.active) endHold(false);
      staticExposure();
      return true;
    }
    // Seamlessly take over an active night coast without clearing or restarting trails.
    if (hold.active && hold.coasting) {
      hold.coasting = false;
      hold.resumedFromCoast = true;
      hold.coastEndElapsedMs = 0;
      hold.pressedAtStart = performance.now();
      setTimeTravel(state => ({ ...state, holding: true, coasting: false }));
      return true;
    }
    if (hold.active) return false;
    const trail = trailCanvasRef.current;
    const trailCtx = trail?.getContext('2d');
    if (!trail || !trailCtx || !snapshotRef.current || !baseCameraRef.current) return false;
    cancelAnimationFrame(hold.raf);
    hold.active = true;
    hold.coasting = false;
    hold.resumedFromCoast = false;
    hold.coastEndElapsedMs = 0;
    hold.startTs = performance.now();
    hold.pressedAtStart = hold.startTs;
    hold.wallPress = dateOverride ?? Date.now();
    hold.offsetAtStart = useSkyStore.getState().timeOffsetMs;
    hold.snapshotDate0 = snapshotRef.current.date.getTime();
    hold.headBlendAtStart = starHeadBlendRef.current;
    hold.positionBlendAtStart = trailPositionBlendRef.current;
    const headPositions = trailHeadPositionsRef.current;
    const headDirections = trailHeadDirectionsRef.current;
    hold.lastShown = -1;
    hold.lastShownTs = 0;
    const startVirtualMs = hold.wallPress + hold.offsetAtStart;
    trailDiscoveryRef.current.lastVirtualMs = startVirtualMs;
    clearTrails();
    setTrailsActive(true);
    trailBufferRef.current.begin(snapshotRef.current, hold.wallPress + hold.offsetAtStart);
    starHeadBlendRef.current = hold.headBlendAtStart;
    trailPositionBlendRef.current = hold.positionBlendAtStart;
    trailHeadPositionsRef.current = headPositions;
    trailHeadDirectionsRef.current = headDirections;
    clearPinned();
    starsRef.current = [];
    visibleStarsRef.current = [];
    previewStarsRef.current = [];
    setHoveredId(null);
    setHoveredPreviewId(null);
    setFrame(null);
    setTimeTravel({ holding: true, coasting: false, speed: SPEED_START, offsetLabel: null });
    const step = (ts: number) => {
      const current = holdRef.current;
      if (!current.active) return;
      const elapsed = Math.max(0, ts - current.startTs);
      if (current.coasting && elapsed >= current.coastEndElapsedMs) {
        settleHold(current.coastEndElapsedMs, true);
        return;
      }
      drawExposureFrame(virtualElapsedMs(elapsed));
      if (ts - current.lastShownTs >= 120) {
        current.lastShownTs = ts;
        const multiplier = speedMultiplier(elapsed);
        const shown = Math.min(SPEED_MAX, Math.round(multiplier / 10) * 10);
        if (shown !== current.lastShown) {
          current.lastShown = shown;
          setTimeTravel(state => ({ ...state, speed: shown }));
        }
      }
      current.raf = requestAnimationFrame(step);
    };
    hold.raf = requestAnimationFrame(step);
    hold.onVisibilityChange = () => { if (document.hidden) endHold(false); };
    document.addEventListener('visibilitychange', hold.onVisibilityChange);
    return true;
  }, [clearPinned, clearTrails, dateOverride, drawExposureFrame, endHold, settleHold, staticExposure, stopMeteorShower]);

  const returnNow = useCallback(() => {
    stopMeteorShower(false);
    resetTrailDiscovery();
    useSkyStore.getState().setTimeOffset(0);
    clearTrails();
    if (skyPreparationRef.current) renderRef.current();
    else computeRef.current();
    setTimeTravel({ holding: false, coasting: false, speed: null, offsetLabel: null });
  }, [clearTrails, resetTrailDiscovery, stopMeteorShower]);

  const handleBackToLive = useCallback(() => {
    stopMeteorShower(false);
    resetTrailDiscovery();
    backToLive();
  }, [backToLive, resetTrailDiscovery, stopMeteorShower]);

  useEffect(() => {
    const sky = skyRef.current;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!sky || !canvas || !ctx) return;

    const previousContext = trailContextRef.current;
    if (previousContext.observer !== observer || previousContext.dateOverride !== dateOverride) {
      const activeShower = showerRef.current;
      const expectedDate = activeShower && (activeShower.staticMode || activeShower.settled)
        ? activeShower.lastVirtualMs
        : activeShower?.plan?.startMs;
      if (
        activeShower?.mode === 'shower' &&
        (previousContext.observer !== observer || dateOverride !== expectedDate)
      ) {
        if (previousContext.observer !== observer) {
          const store = useSkyStore.getState();
          const committedMs = (store.dateOverride ?? activeShower.lastVirtualMs) + store.timeOffsetMs;
          stopMeteorShower(true, committedMs);
        } else {
          stopMeteorShower(false);
        }
      }
      resetTrailDiscovery();
      clearTrails();
      const offset = useSkyStore.getState().timeOffsetMs;
      setTimeTravel({ holding: false, coasting: false, speed: null, offsetLabel: offset ? formatOffset(offset) : null });
    }
    trailContextRef.current = { observer, dateOverride };

    let snapshot: SkySnapshot;
    let timeFrameCache: {
      base: SkySnapshot; timestamp: number; snapshot: SkySnapshot; horizon: readonly number[];
      sourceCamera: Camera; camera: Camera;
    } | null = null;
    let widestSky: SkySnapshot | null = null;
    let computeDurationMs = 0;
    let rafId = 0;
    const compute = () => {
      const started = performance.now();
      snapshot = computeSky(new Date((dateOverride ?? Date.now()) + useSkyStore.getState().timeOffsetMs), observer, pollutionRef.current);
      const state = useSkyStore.getState();
      if (state.skyLookMode === 'ideal') snapshot.cityLimitingMagnitude = state.pollution.limitingMagnitude;
      snapshotRef.current = snapshot;
      if (!widestSky || snapshot.pollution.limitingMagnitude >= widestSky.pollution.limitingMagnitude) widestSky = snapshot;
      computeDurationMs = performance.now() - started;
    };
    prepareSkyRef.current = (target, targetCityLimit, onReady) => {
      const token = {};
      skyPreparationRef.current = token;
      let cancelled = false;
      let frameId = 0;
      let spentMs = 0;
      const publish = (prepared: SkySnapshot) => {
        if (cancelled || skyPreparationRef.current !== token) return;
        skyPreparationRef.current = null;
        snapshot = prepared;
        snapshotRef.current = prepared;
        computeDurationMs = spentMs;
        onReady();
      };
      const cached = widestSky && widestSky.pollution.limitingMagnitude >= target.limitingMagnitude
        ? widestSky : null;
      if (cached) {
        const limit = target.limitingMagnitude;
        const narrower = limit < cached.pollution.limitingMagnitude;
        const prepared = {
          ...cached,
          pollution: target,
          cityLimitingMagnitude: targetCityLimit,
          celestialStars: narrower ? cached.celestialStars.filter(star => star.mag <= limit) : cached.celestialStars,
          stars: narrower ? cached.stars.filter(star => star.mag <= limit) : cached.stars,
        };
        frameId = requestAnimationFrame(() => publish(prepared));
      } else {
        const timestamp = new Date((dateOverride ?? Date.now()) + useSkyStore.getState().timeOffsetMs);
        const computation = createSkyComputation(timestamp, observer, target);
        const step = () => {
          const started = performance.now();
          const prepared = computation.runFor(4);
          spentMs += performance.now() - started;
          if (!prepared) {
            frameId = requestAnimationFrame(step);
            return;
          }
          prepared.cityLimitingMagnitude = targetCityLimit;
          if (!widestSky || prepared.pollution.limitingMagnitude >= widestSky.pollution.limitingMagnitude) widestSky = prepared;
          publish(prepared);
        };
        frameId = requestAnimationFrame(step);
      }
      return () => {
        cancelled = true;
        if (skyPreparationRef.current === token) skyPreparationRef.current = null;
        cancelAnimationFrame(frameId);
      };
    };
    const currentFrame = () => {
      const camera = cameraRef.current;
      if (!camera || !snapshot) return null;
      const liveTimestamp = (dateOverride ?? Date.now()) + useSkyStore.getState().timeOffsetMs;
      // Human-scale interaction does not need the horizon subset rebuilt more than once per second.
      const timestamp = snapshot.date.getTime() + Math.floor((liveTimestamp - snapshot.date.getTime()) / 1000) * 1000;
      const advanceMs = timestamp - snapshot.date.getTime();
      if (timeFrameCache?.base === snapshot && timeFrameCache.timestamp === timestamp) {
        return {
          snapshot: timeFrameCache.snapshot,
          camera: timeFrameCache.sourceCamera === camera ? timeFrameCache.camera
            : cameraAtOffset(camera, observer.latitude, advanceMs),
          horizon: timeFrameCache.horizon,
        };
      }
      const advanced = snapshotAtOffset(snapshot, camera, advanceMs);
      const horizon = zenithAtOffset(observer.latitude, advanceMs);
      timeFrameCache = { base: snapshot, timestamp, snapshot: advanced.snapshot, horizon,
        sourceCamera: camera, camera: advanced.camera };
      return {
        ...advanced,
        horizon,
      };
    };
    const drawStars = ({ snapshot: current, camera, horizon }: ReturnType<typeof snapshotAtOffset> & { horizon: readonly number[] }, panFrameStart?: number) => {
      const groundY = baseCameraRef.current ? horizonScreenY(baseCameraRef.current) : Infinity;
      const style = {
        isDark: isDarkRef.current,
        mobile: camera.width < MOBILE_BREAKPOINT_PX,
        presentation: 'look-up' as const,
        horizonY: groundY,
        trailBlend: starHeadBlendRef.current,
        trailPositionBlend: trailPositionBlendRef.current,
        magnitudeLimit: Math.min(starDetailLimitRef.current,
          pointerDown.current?.dragging ? pointerDown.current.magnitudeLimit : Infinity),
      };
      const rendered = projectSkyStars(current, camera, style);
      if (baseCameraRef.current && style.trailPositionBlend > 0) {
        refreshTrailAnchors(baseCameraRef.current, rendered);
        for (const entry of rendered) {
          entry.point = trailHeadPoint(entry.point, trailHeadPositionsRef.current.get(entry.star.id), style.trailPositionBlend);
        }
      }
      drawSky(ctx, current, camera, style, rendered);
      renderGuides(snapshot, camera, horizon, false, current.date.getTime());
      renderGround(current.twilight);
      renderRetainedTrails();
      const pan = pointerDown.current?.dragging ? pointerDown.current : null;
      if (pan && panFrameStart !== undefined && pan.magnitudeLimit === Infinity) {
        const elapsed = performance.now() - panFrameStart;
        if (elapsed > PAN_FRAME_BUDGET_MS) {
          pan.slowFrames.push(elapsed);
          if (pan.slowFrames.length === SLOW_PAN_FRAMES) {
            const limit = pan.slowFrames.every(ms => ms > SLOWER_PAN_FRAME_MS) ? 5.2 : 5.8;
            pan.magnitudeLimit = limit;
          }
        } else pan.slowFrames.length = 0;
      }
      return rendered.filter(entry => entry.point.y <= groundY);
    };
    const render = () => {
      if (showerRef.current?.mode === 'shower') {
        if (showerRef.current.staticMode || showerRef.current.settled) drawStaticShower();
        return;
      }
      const current = currentFrame();
      if (!current) return;
      const { camera, snapshot: displayed, horizon } = current;
      const started = performance.now();
      const rendered = drawStars(current, started);
      if (draggingRef.current || holdRef.current.active) {
        if (draggingRef.current) {
          const published = useSkyStore.getState().snapshotDate;
          if (published === null || Math.abs(displayed.date.getTime() - published) >= 1000) {
            setSnapshotDate(displayed.date.getTime());
          }
        }
        if (new URLSearchParams(window.location.search).has('skydebug')) {
          (window as unknown as Record<string, unknown>).__sky = {
            observer: displayed.observer, lightPollution: displayed.pollution,
            snapshot: displayed, camera, rendered, interactiveStars: [], facing: facingRef.current,
            view: viewRef.current, dragging: draggingRef.current, localCamera: baseCameraRef.current,
            groundY: horizonScreenY(baseCameraRef.current!), campfire: projectCampfire(baseCameraRef.current!),
            computeDurationMs, renderDurationMs: performance.now() - started,
          };
        }
        return;
      }
      setSnapshotDate(displayed.date.getTime());
      const stars = interactiveStars(rendered, camera);
      starsRef.current = stars;
      reconcilePinned(stars.map(({ star }) => star.id));
      const previewStars = readConstellationPreview(new URLSearchParams(window.location.search).get('constellationPreview')) === null
        ? [] : constellationHitTargets(rendered, displayed.constellationStars, camera, horizon);
      previewStarsRef.current = previewStars;
      visibleStarsRef.current = rendered.filter(({ point }) => point.x >= 0 && point.x <= camera.width && point.y >= 0 && point.y <= camera.height);
      const groundY = horizonScreenY(baseCameraRef.current!);
      setFrame({ camera, snapshot: displayed, horizon, rendered, stars, groundY });

      if (new URLSearchParams(window.location.search).has('skydebug')) {
        (window as unknown as Record<string, unknown>).__sky = {
          observer: displayed.observer,
          lightPollution: displayed.pollution,
          snapshot: displayed, camera, rendered, interactiveStars: stars, facing: facingRef.current,
          view: viewRef.current, dragging: false, localCamera: baseCameraRef.current,
          groundY, campfire: projectCampfire(baseCameraRef.current!),
          computeDurationMs, renderDurationMs: performance.now() - started,
        };
      }
    };
    renderRef.current = render;
    redrawStarsRef.current = () => {
      const current = currentFrame();
      if (current) drawStars(current);
    };
    computeRef.current = () => { compute(); render(); };
    recomputeSnapshotRef.current = compute;
    reprojectRef.current = () => {
      const previous = baseCameraRef.current;
      if (!previous) return;
      baseCameraRef.current = createLookUpCamera(previous.width, previous.height, viewRef.current);
      cameraRef.current = baseCameraRef.current;
      render();
    };
    const resize = () => {
      const width = sky.clientWidth;
      const height = sky.clientHeight;
      if (!width || !height) return;
      setSkySize(current => current?.width === width && current.height === height ? current : { width, height });
      fitViewport(width, height);
      const bounds = sky.getBoundingClientRect();
      skyRectRef.current = { left: bounds.left, top: bounds.top, width, height };
      const dpr = Math.min(window.devicePixelRatio || 1, width < MOBILE_BREAKPOINT_PX ? 1.5 : 2);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const trail = trailCanvasRef.current;
      if (trail) {
        trail.width = canvas.width;
        trail.height = canvas.height;
        const trailCtx = trail.getContext('2d');
        trailCtx?.setTransform(dpr, 0, 0, dpr, 0, 0);
        trailCtx?.clearRect(0, 0, width, height);
      }
      const shower = showerCanvasRef.current;
      if (shower) {
        if (shower.width !== canvas.width || shower.height !== canvas.height) {
          shower.width = canvas.width;
          shower.height = canvas.height;
        }
        shower.getContext('2d')?.setTransform(dpr, 0, 0, dpr, 0, 0);
      }
      const guides = guidesCanvasRef.current;
      if (guides) {
        guides.width = canvas.width;
        guides.height = canvas.height;
        guides.getContext('2d')?.setTransform(dpr, 0, 0, dpr, 0, 0);
      }
      const ground = groundCanvasRef.current;
      if (ground) {
        ground.width = canvas.width;
        ground.height = canvas.height;
        ground.getContext('2d')?.setTransform(dpr, 0, 0, dpr, 0, 0);
      }
      baseCameraRef.current = createLookUpCamera(width, height, viewRef.current);
      cameraRef.current = baseCameraRef.current;
      render();
    };
    const resizeObserver = new ResizeObserver(() => {
      const previous = baseCameraRef.current;
      const width = sky.clientWidth;
      const dpr = Math.min(window.devicePixelRatio || 1, width < MOBILE_BREAKPOINT_PX ? 1.5 : 2);
      if (previous?.width === width && previous.height === sky.clientHeight && canvas.width === Math.round(width * dpr)) return;
      finishPan();
      if (holdRef.current.active) endHold(false);
      cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(resize);
    });

    compute();
    resize();
    resizeObserver.observe(sky);
    const timer = dateOverride === null ? window.setInterval(() => {
      if (holdRef.current.active || skyPreparationRef.current || showerRef.current?.mode === 'shower') return;
      compute();
      render();
    }, SKY_UPDATE_INTERVAL_MS) : null;
    const clockTimer = dateOverride === null ? window.setInterval(() => {
      if (!holdRef.current.active && showerRef.current?.mode !== 'shower') render();
    }, 1000) : null;
    return () => {
      finishPan(false);
      stopHold();
      resizeObserver.disconnect();
      cancelAnimationFrame(rafId);
      if (timer !== null) window.clearInterval(timer);
      if (clockTimer !== null) window.clearInterval(clockTimer);
      renderRef.current = () => {};
      redrawStarsRef.current = () => {};
      reprojectRef.current = () => {};
      computeRef.current = () => {};
      recomputeSnapshotRef.current = () => {};
      prepareSkyRef.current = () => () => {};
    };
  }, [observer, dateOverride, setSnapshotDate, reconcilePinned, clearTrails, drawStaticShower, endHold, stopHold, stopMeteorShower, renderGuides, renderGround, renderRetainedTrails, refreshTrailAnchors, finishPan, fitViewport, resetTrailDiscovery]);

  const captureLighting = useCallback(() => {
    const canvas = canvasRef.current;
    const trail = trailCanvasRef.current;
    const hasTrails = trailBufferRef.current.hasTrails();
    if (!canvas || !trail || (reducedRef.current && !hasTrails)) return;
    const outgoing = document.createElement('canvas');
    outgoing.width = canvas.width;
    outgoing.height = canvas.height;
    outgoing.className = 'absolute inset-0 h-full w-full pointer-events-none';
    outgoing.setAttribute('aria-hidden', 'true');
    const ctx = outgoing.getContext('2d');
    if (!ctx) return;
    ctx.fillStyle = groundColorRef.current;
    ctx.fillRect(0, 0, outgoing.width, outgoing.height);
    ctx.drawImage(canvas, 0, 0);
    if (hasTrails) {
      ctx.globalAlpha = Number(trail.style.opacity || 1);
      ctx.drawImage(trail, 0, 0);
    }
    const previous = lightingLayerRef.current?.canvas;
    if (previous) {
      ctx.globalAlpha = Number(getComputedStyle(previous).opacity);
      ctx.drawImage(previous, 0, 0);
      removeLightingLayer();
    }
    trail.after(outgoing);
    lightingLayerRef.current = { canvas: outgoing };
  }, [removeLightingLayer]);

  useLayoutEffect(() => {
    pollutionRef.current = pollution;
    const switching = previousLookMode.current !== skyLookMode;
    const snapshot = snapshotRef.current;
    if (!snapshot || snapshot.observer !== observer || trailContextRef.current.dateOverride !== dateOverride) {
      previousLookMode.current = skyLookMode;
      return;
    }
    if (snapshot.pollution === pollution && snapshot.cityLimitingMagnitude === cityLimit) {
      previousLookMode.current = skyLookMode;
      if (switching) renderRef.current();
      return;
    }
    previousLookMode.current = skyLookMode;
    const holding = holdRef.current.active;
    const hadTrails = holdRef.current.active || trailBufferRef.current.hasTrails();
    if (!switching && holding) return;
    if (switching && showerRef.current?.mode === 'shower') {
      stopMeteorShower(true);
    }
    if (switching) captureLighting();
    if (switching && hadTrails) {
      finishHoldForLightingChange();
      clearTrails(true);
    }
    const cancel = prepareSkyRef.current(pollution, cityLimit, () => {
      renderRef.current();
      if (switching) revealLighting();
    });
    return () => {
      cancel();
      if (switching) removeLightingLayer();
    };
  }, [observer, dateOverride, pollution, cityLimit, skyLookMode, captureLighting, clearTrails,
    finishHoldForLightingChange, removeLightingLayer, revealLighting, stopMeteorShower]);

  useLayoutEffect(() => removeLightingLayer, [view, isDark, observer, dateOverride, removeLightingLayer]);

  useEffect(() => () => {
    window.clearTimeout(starDetailTimerRef.current);
    stopMeteorShower(false);
    clearTrails();
    useSkyStore.getState().setTimeOffset(0);
  }, [clearTrails, stopMeteorShower]);

  useEffect(() => {
    const blur = () => { finishPan(); };
    const hidden = () => { if (document.hidden) finishPan(); };
    window.addEventListener('blur', blur);
    document.addEventListener('visibilitychange', hidden);
    return () => {
      window.removeEventListener('blur', blur);
      document.removeEventListener('visibilitychange', hidden);
    };
  }, [finishPan]);

  useLayoutEffect(() => {
    const locationChanged = previousObserverRef.current !== observer;
    const facingChanged = facingRef.current !== facing;
    const viewChanged = viewRef.current.azimuth !== view.azimuth || viewRef.current.altitude !== view.altitude;
    if (!facingChanged && !locationChanged && !viewChanged) return;
    if (facingChanged || locationChanged) finishPan(false);
    if (locationChanged) {
      stopHold();
      if (showerRef.current?.mode === 'shower') {
        const store = useSkyStore.getState();
        const committedMs = (store.dateOverride ?? showerRef.current.lastVirtualMs) + store.timeOffsetMs;
        stopMeteorShower(true, committedMs);
      } else {
        stopMeteorShower(false);
      }
    } else {
      if ((facingChanged || (viewChanged && !draggingRef.current)) && showerRef.current?.mode === 'shower') {
        showerRef.current.panCancelled = true;
      }
      if (!draggingRef.current) endHold(false);
    }
    previousObserverRef.current = observer;
    facingRef.current = facing;
    viewRef.current = view;
    if (!facingChanged && !locationChanged) {
      reprojectRef.current();
      return;
    }
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (facingChanged && baseCameraRef.current && baseCameraRef.current.width < MOBILE_BREAKPOINT_PX &&
      !reduced && !trailBufferRef.current.hasTrails() &&
      (snapshotRef.current?.celestialStars.length ?? 0) > 4_105) {
      starDetailLimitRef.current = 5.8;
      restoreStarDetail();
    }
    setHoveredId(null);
    setHoveredPreviewId(null);
    pointerStarRef.current = null;
    suppressedStarRef.current = null;
    pointerDown.current = null;
    clearPinned();
    if (!locationChanged && trailBufferRef.current.hasTrails()) {
      reprojectRef.current();
      return;
    }
    const layer = directionLayerRef.current;
    const previous = previousLayerRef.current;
    const canvas = canvasRef.current;
    if (layer && previous && canvas && !reduced) {
      const copy = document.createElement('canvas');
      copy.width = canvas.width;
      copy.height = canvas.height;
      copy.className = 'absolute inset-0 h-full w-full';
      copy.getContext('2d')?.drawImage(canvas, 0, 0);
      previous.replaceChildren(copy);
    }
    if (!locationChanged) reprojectRef.current();
    if (!layer || !previous || reduced) return;
    const duration = locationChanged ? 420 : 300;
    const incoming = layer.animate([
      { opacity: 0, transform: locationChanged ? 'scale(0.985)' : 'none' },
      { opacity: 1, transform: 'none' },
    ], { duration, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' });
    const outgoing = previous.animate([{ opacity: 1 }, { opacity: 0 }], { duration, easing: 'ease-out' });
    outgoing.onfinish = () => previous.replaceChildren();
    return () => {
      incoming.cancel();
      outgoing.cancel();
      previous.replaceChildren();
    };
  }, [facing, view, observer, clearPinned, endHold, stopHold, stopMeteorShower, finishPan, restoreStarDetail]);

  useEffect(() => {
    isDarkRef.current = isDark;
    groundColorRef.current = getComputedStyle(document.documentElement).getPropertyValue('--background').trim();
    renderRef.current();
    if (showerRef.current?.mode === 'shower' && (showerRef.current.staticMode || showerRef.current.settled)) {
      drawStaticShower();
    }
  }, [isDark, drawStaticShower]);

  useEffect(() => {
    reducedRef.current = reducedMotion;
  }, [reducedMotion]);
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const query = window.matchMedia('(prefers-reduced-motion: reduce)');
    const syncInitial = () => {
      reducedRef.current = query.matches;
      setReducedMotion(query.matches);
    };
    const onChange = () => {
      reducedRef.current = query.matches;
      setReducedMotion(query.matches);
      if (query.matches && holdRef.current.active) endHoldRef.current(false);
      if (query.matches && showerRef.current && !showerRef.current.staticMode && !showerRef.current.settled) {
        stopMeteorShowerRef.current(showerRef.current.mode === 'shower');
      }
    };
    syncInitial();
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }, []);

  // Leaving Look Up hands the sky over to the page background: a viewport-sized
  // layer renders the background's current-time view beneath the
  // captured star bitmap, then both rise together while the real background
  // slides in from below. At landing the layer is pixel-identical to the
  // background, so the handover is invisible.
  useEffect(() => {
    const canvas = canvasRef.current;
    return () => {
      const rect = skyRectRef.current;
      if (!canvas || !rect) return;
      if (window.location.pathname.replace(/\/$/, '') === '/stars-above') return;
      if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

      const state = useSkyStore.getState();
      const snapshot = computeSky(new Date(state.dateOverride ?? Date.now()), state.observer, state.pollution);

      const width = window.innerWidth;
      const height = window.innerHeight;
      const mobile = width < MOBILE_BREAKPOINT_PX;
      // Mirrors look-up-arrive's from-offset in globals.css (negated) so the
      // exit retraces the entry path upward.
      const rise = height * (mobile ? 0.35 : 0.3) - rect.top - rect.height / 2;
      const easing = 'cubic-bezier(0.55, 0, 0.85, 0.36)';

      const ghost = document.createElement('div');
      ghost.className = 'look-up-exit-ghost';
      ghost.setAttribute('aria-hidden', 'true');
      Object.assign(ghost.style, { position: 'fixed', inset: '0', zIndex: '5', pointerEvents: 'none' });

      // Bottom layer: the page background's exact rendering of the same sky,
      // pre-offset so it is viewport-aligned at the moment of landing.
      const view = document.createElement('canvas');
      view.className = 'look-up-exit-view';
      const dpr = Math.min(window.devicePixelRatio || 1, mobile ? 1.5 : 2);
      view.width = Math.floor(width * dpr);
      view.height = Math.floor(height * dpr);
      const viewContext = view.getContext('2d');
      if (!viewContext) return;
      viewContext.setTransform(dpr, 0, 0, dpr, 0, 0);
      drawSky(viewContext, snapshot, createCamera(width, height, SKY_VIEW,
        mobile ? SKY_CENTER_Y.mobile : SKY_CENTER_Y.desktop), { isDark: isDarkRef.current, mobile });
      Object.assign(view.style, { position: 'absolute', left: '0', top: '0',
        width: `${width}px`, height: `${height}px`, transform: `translateY(${-rise}px)` });

      // Top layer: the captured Look Up star bitmap, dissolving in place.
      const stars = document.createElement('canvas');
      stars.className = 'look-up-exit-stars';
      stars.width = canvas.width;
      stars.height = canvas.height;
      const starContext = stars.getContext('2d');
      if (!starContext) return;
      starContext.drawImage(canvas, 0, 0);
      Object.assign(stars.style, { position: 'absolute', left: `${rect.left}px`, top: `${rect.top}px`,
        width: `${rect.width}px`, height: `${rect.height}px` });

      ghost.append(view, stars);
      document.body.appendChild(ghost);

      const exit = ghost.animate(
        [
          { transform: 'translateY(0px)' },
          { transform: `translateY(${rise}px)` },
        ],
        { duration: 480, easing, fill: 'forwards' },
      );
      stars.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 480, easing, fill: 'forwards' });
      document.querySelector('.sky-background')?.animate(
        [
          { transform: `translateY(${-rise}px)` },
          { transform: 'translateY(0px)' },
        ],
        { duration: 480, easing },
      );
      const remove = () => ghost.remove();
      exit.addEventListener('finish', remove);
      exit.addEventListener('cancel', remove);
    };
  }, []);

  useEffect(() => {
    if (!frame) return;
    const named = new Set(frame.stars.map(({ star }) => star.id));
    const previews = new Set(previewStarsRef.current.map(({ star }) => star.id));
    setHoveredId(id => id !== null && named.has(id) ? id : null);
    setHoveredPreviewId(id => id !== null && previews.has(id) ? id : null);
    if (pointerStarRef.current !== null && !named.has(pointerStarRef.current) && !previews.has(pointerStarRef.current)) {
      pointerStarRef.current = null;
    }
    if (suppressedStarRef.current !== null && !named.has(suppressedStarRef.current) && !previews.has(suppressedStarRef.current)) {
      suppressedStarRef.current = null;
    }
  }, [frame]);

  useEffect(() => {
    if (previousPinCount.current > 0 && pinnedIds.length === 0) {
      suppressedStarRef.current = pointerStarRef.current;
      setHoveredId(null);
      setHoveredPreviewId(null);
    }
    previousPinCount.current = pinnedIds.length;
  }, [pinnedIds.length]);

  useEffect(() => {
    const clear = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      if (useSkyStore.getState().detailsOpen) return;
      if (showerRef.current?.mode === 'shower') stopMeteorShower(true);
      suppressedStarRef.current = pointerStarRef.current;
      setHoveredId(null);
      setHoveredPreviewId(null);
      clearPinned();
    };
    document.addEventListener('keydown', clear);
    return () => document.removeEventListener('keydown', clear);
  }, [clearPinned, stopMeteorShower]);

  const hit = (event: PointerEvent<HTMLDivElement>, stars: readonly RenderedStar[] = starsRef.current) => {
    if (holdRef.current.active || showerRef.current?.mode === 'shower') return null;
    const bounds = sceneRef.current?.getBoundingClientRect() ?? event.currentTarget.getBoundingClientRect();
    const camera = baseCameraRef.current;
    if (camera && event.clientY - bounds.top > horizonScreenY(camera)) return null;
    const radius = event.pointerType === 'mouse' ? LOOK_UP_HIT_RADIUS.mouse : LOOK_UP_HIT_RADIUS.touch;
    return hitTestStar(stars, event.clientX - bounds.left, event.clientY - bounds.top, radius);
  };
  const hitNamed = (event: PointerEvent<HTMLDivElement>) => {
    if (holdRef.current.active || showerRef.current?.mode === 'shower') return null;
    const bounds = sceneRef.current?.getBoundingClientRect() ?? event.currentTarget.getBoundingClientRect();
    const camera = baseCameraRef.current;
    if (camera && event.clientY - bounds.top > horizonScreenY(camera)) return null;
    const isMouse = event.pointerType === 'mouse';
    const radius = isMouse ? LOOK_UP_HIT_RADIUS.mouse : LOOK_UP_HIT_RADIUS.touch;
    const snapRadius = isMouse ? LOOK_UP_NAMED_SNAP_RADIUS.mouse : LOOK_UP_NAMED_SNAP_RADIUS.touch;
    return hitTestNamedStar(
      starsRef.current,
      visibleStarsRef.current,
      event.clientX - bounds.left,
      event.clientY - bounds.top,
      radius,
      snapRadius,
    );
  };
  const toggleNamedStar = (id: number) => {
    const wasPinned = useLabelStore.getState().pinnedIds.includes(id);
    hintActionsRef.current.exploreCompleted();
    if (wasPinned) {
      suppressedStarRef.current = id;
      setHoveredId(null);
      setHoveredPreviewId(null);
    }
    togglePinned(id);
    if (!wasPinned) {
      const matchedStar = starsRef.current.find(({ star }) => star.id === id)?.star;
      if (id === POLARIS_HYG_ID || matchedStar?.hip === POLARIS_HIP) {
        discoverSky({ type: 'polaris', found: true });
      }
      const nextPinnedIds = useLabelStore.getState().pinnedIds;
      const constellationCount = countPinnedConstellations(nextPinnedIds, constellationForStarId);
      if (constellationCount >= CONSTELLATION_DISCOVERY_COUNT) {
        discoverSky({ type: 'constellations', constellationCount });
      }
    }
  };
  const activeStars = frame?.stars.filter(({ star }) => pinnedIds.includes(star.id)) ?? [];
  const hoverStar = frame?.stars.find(
    ({ star }) => star.id === hoveredId && !pinnedIds.includes(star.id)) ?? null;

  return (
    <div
      ref={skyRef}
      className="look-up-sky absolute inset-0 overflow-hidden"
      data-time-holding={timeTravel.holding || timeTravel.coasting ? '' : undefined}
      data-trails-active={trailsActive ? '' : undefined}
      data-shower-active={showerActive ? '' : undefined}
      data-view-dragging={dragging ? '' : undefined}
      role="region"
      tabIndex={-1}
      aria-label={`${directionName(view.azimuth)}-facing starry sky`}
      style={{ cursor: dragging ? 'grabbing' : hoveredId !== null ? 'pointer' : 'grab' }}
      onPointerMove={(event) => {
        const pointer = pointerDown.current;
        if (pointer && pointer.id === event.pointerId) {
          const dx = event.clientX - pointer.x, dy = event.clientY - pointer.y;
          if (!pointer.dragging && Math.hypot(dx, dy) > 10) {
            pointer.dragging = true;
            draggingRef.current = true;
            if (showerRef.current?.mode === 'shower') showerRef.current.panCancelled = true;
            removeLightingLayer();
            endHold(false);
            setDragging(true);
            setHoveredId(null);
            setHoveredPreviewId(null);
            pointerStarRef.current = null;
            suppressedStarRef.current = null;
            setFrame(null);
          }
          if (pointer.dragging) {
            pointer.latestView = dragSkyView(pointer.view, dx, dy, pointer.camera);
            if (!panRafRef.current) {
              panRafRef.current = requestAnimationFrame(() => {
                panRafRef.current = 0;
                const current = pointerDown.current;
                if (current?.dragging) setView(current.latestView);
              });
            }
          }
          return;
        }
        if (event.pointerType === 'mouse') {
          const namedId = hitNamed(event)?.star.id ?? null;
          const previewId = namedId !== null
            ? (previewStarsRef.current.some(entry => entry.star.id === namedId) ? namedId : null)
            : hit(event, previewStarsRef.current)?.star.id ?? null;
          const targetId = previewId ?? namedId;
          pointerStarRef.current = targetId;
          if (targetId !== suppressedStarRef.current) suppressedStarRef.current = null;
          setHoveredId(namedId === suppressedStarRef.current ? null : namedId);
          setHoveredPreviewId(previewId === suppressedStarRef.current ? null : previewId);
        }
      }}
      onPointerLeave={() => {
        if (pointerDown.current) return;
        setHoveredId(null);
        setHoveredPreviewId(null);
        pointerStarRef.current = null;
        suppressedStarRef.current = null;
      }}
      onPointerDown={(event) => {
        if (event.button !== 0 || !event.isPrimary || pointerDown.current || !baseCameraRef.current) return;
        event.currentTarget.focus({ preventScroll: true });
        event.currentTarget.setPointerCapture(event.pointerId);
        pointerDown.current = {
          id: event.pointerId, x: event.clientX, y: event.clientY, view: viewRef.current,
          camera: baseCameraRef.current, dragging: false, latestView: viewRef.current,
          slowFrames: [], magnitudeLimit: Infinity,
        };
      }}
      onPointerUp={(event) => {
        const start = pointerDown.current;
        if (!start || start.id !== event.pointerId || event.button !== 0 || !event.isPrimary) return;
        if (start.dragging) start.latestView = dragSkyView(start.view, event.clientX - start.x, event.clientY - start.y, start.camera);
        if (finishPan() || Math.hypot(event.clientX - start.x, event.clientY - start.y) > 10) return;
        const star = hitNamed(event)?.star;
        if (star) toggleNamedStar(star.id);
      }}
      onPointerCancel={() => { finishPan(); }}
      onLostPointerCapture={() => { if (pointerDown.current) finishPan(); }}
    >
      <SkyHintsProvider
        ready={skySize !== null}
        skyHeight={skySize?.height ?? null}
        holding={timeTravel.holding}
        coasting={timeTravel.coasting}
        dragging={dragging}
        nightSky={!!frame && frame.snapshot.sunAltitude <= -12}
        polarisVisible={!!frame && frame.snapshot.sunAltitude <= -12 &&
          frame.stars.some(({ star }) => star.hip === POLARIS_HIP)}
        panelOpen={logOpen || detailsOpen || showerActive}
      >
      <SkyHintActionsBridge actionsRef={hintActionsRef} />
      <div className="look-up-ground-objects pointer-events-none absolute inset-0 z-20">
        <Campfire camera={localCamera} dragging={dragging} suppressDirectionTracking={showerActive} skyRef={skyRef} />
      </div>
      <CampfireLog
        skyHeight={frame?.camera.height ?? skySize?.height}
        onOpenChange={setLogOpen}
        showerPreviewLabel={showerPreviewLabel}
        showerActive={showerActive}
        onWatchMeteorShower={() => startMeteorShower()}
        onStopMeteorShower={() => stopMeteorShower(true)}
      />
      <button
        type="button"
        className="sky-tool-button sky-guides-toggle"
        aria-label={guidesOpen ? 'Hide sky grid' : 'Show sky grid'}
        aria-pressed={guidesOpen}
        onPointerDown={event => event.stopPropagation()}
        onPointerUp={event => event.stopPropagation()}
        onPointerMove={event => event.stopPropagation()}
        onClick={event => {
          event.stopPropagation();
          guidesOpenRef.current = !guidesOpenRef.current;
          setGuidesOpen(guidesOpenRef.current);
          const current = guideFrameRef.current;
          if (current && guidesOpenRef.current) renderGuides(current.snapshot, current.camera, current.horizon, true, current.timestamp);
        }}
      >
        {guidesOpen ? <Check size={15} strokeWidth={1.6} aria-hidden="true" />
          : <Grid2X2 size={15} strokeWidth={1.6} aria-hidden="true" />}
        Grid
      </button>
      {!dragging && pinnedIds.length > 0 && (
        <button
          type="button"
          className="sky-clear-names absolute z-30 text-xs text-neutral-500 hover:text-accent transition-colors duration-200 rounded focus-visible:outline-2 focus-visible:outline-accent focus-visible:outline-offset-2"
          onPointerDown={(event) => event.stopPropagation()}
          onPointerUp={(event) => event.stopPropagation()}
          onPointerMove={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation();
            suppressedStarRef.current = pointerStarRef.current;
            setHoveredId(null);
            setHoveredPreviewId(null);
            clearPinned();
          }}
        >
          Clear names
        </button>
      )}
      <TrailControls
        holding={timeTravel.holding}
        coasting={timeTravel.coasting}
        speed={timeTravel.speed}
        offsetLabel={timeTravel.offsetLabel}
        reduced={reducedMotion}
        preview={dateOverride !== null}
        shower={showerHud}
        onNextShower={advanceMeteorShower}
        onStopShower={() => stopMeteorShower(true)}
        onHoldStart={startHold}
        onHoldEnd={endHold}
        onReturnNow={returnNow}
        onBackToLive={handleBackToLive}
      />
      <SkyViewControls dragging={dragging} />
      <div ref={sceneRef} className="look-up-scene absolute inset-0">
      <MeteorBackground maxYFraction={0.9} paused={trailsActive || timeTravel.holding || showerActive} skyCameraRef={baseCameraRef} />
      <div ref={directionLayerRef} className="look-up-direction absolute inset-0">
      {frame && <Suspense fallback={null}>
        <ConstellationPreview
          key={`${facing}:${frame.camera.width}:${frame.camera.height}:${frame.snapshot.observer.latitude}:${frame.snapshot.observer.longitude}:${frame.snapshot.pollution.limitingMagnitude}`}
          starId={hoveredPreviewId} selectedStarIds={pinnedIds} pinnedConstellations={pinnedConstellations}
          rendered={frame.rendered} constellationStars={frame.snapshot.constellationStars}
          camera={frame.camera} horizon={frame.horizon} labelHeight={Math.min(frame.camera.height, frame.groundY)} skyRef={skyRef} sceneRef={sceneRef} />
      </Suspense>}
      <canvas ref={canvasRef} aria-hidden="true" className="look-up-stars absolute inset-0 h-full w-full" />
      <canvas ref={trailCanvasRef} aria-hidden="true" className="look-up-trails absolute inset-0 h-full w-full" />
      <canvas ref={showerCanvasRef} aria-hidden="true" className="look-up-shower absolute inset-0 h-full w-full" />
      <SkyGuides ref={guidesCanvasRef} visible={guidesOpen} />
      {frame?.stars.map(({ star, name, point }) => (
        <button
          key={star.id}
          type="button"
          className="look-up-star-focus absolute rounded-full"
          style={{ left: point.x, top: point.y }}
          aria-label={`${name.chinese}, ${name.english}`}
          aria-pressed={pinnedIds.includes(star.id)}
          onFocus={(event) => {
            if (event.currentTarget.matches(':focus-visible')) {
              pointerStarRef.current = star.id;
              suppressedStarRef.current = null;
              setHoveredId(star.id);
              setHoveredPreviewId(star.id);
            }
          }}
          onBlur={() => {
            setHoveredId(null); setHoveredPreviewId(null);
            pointerStarRef.current = null; suppressedStarRef.current = null;
          }}
          onClick={(event) => {
            if (event.detail === 0) toggleNamedStar(star.id);
          }}
        />
      ))}
      {frame && <StarLabels stars={hoverStar ? [...activeStars, hoverStar] : activeStars}
        camera={{ ...frame.camera, height: Math.min(frame.camera.height, frame.groundY) }} skyRef={skyRef} sceneRef={sceneRef} />}
      </div>
      <div ref={previousLayerRef} aria-hidden="true" className="look-up-previous absolute inset-0 pointer-events-none" />
      <canvas ref={groundCanvasRef} aria-hidden="true" className="look-up-ground pointer-events-none absolute inset-0 z-40 h-full w-full" />
      </div>
      </SkyHintsProvider>
    </div>
  );
}
