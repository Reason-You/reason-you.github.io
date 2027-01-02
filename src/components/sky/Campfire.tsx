'use client';

import { useCallback, useEffect, useId, useReducer, useRef, useState, type CSSProperties, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { useSkyDirection } from './SkyDirection';
import { campfireReducer, INITIAL_CAMPFIRE, observationFacing, OBSERVATION_DWELL_MS } from '@/lib/achievements/session';
import { canHaveSpecialOutcome, isStarlit, roastTimings } from '@/lib/achievements/marshmallow';
import { createMarshmallowMeteor, type MarshmallowMeteorFlight } from '@/lib/sky/marshmallow-meteor';
import type { Camera } from '@/lib/sky/projection';
import { projectCampfire } from '@/lib/sky/ground';
import { clearCampfireArrival, hasCampfireArrival } from '@/lib/sky/entry-intent';
import MarshmallowMeteor from './MarshmallowMeteor';
import { selectActiveAchievementNotice, useAchievementStore } from '@/lib/stores/achievementStore';
import AchievementToast from './AchievementToast';
import { SkyHint, useSkyHints } from './SkyHints';
import './campfire.css';

const EMBER_PATHS = [
  { left: '47%', drift: '-9px', rise: '-46px' },
  { left: '54%', drift: '12px', rise: '-38px' },
  { left: '50%', drift: '-3px', rise: '-53px' },
] as const;

// Marshmallow lifecycle while the fire burns:
//   idle → entering → roasting → ready → eating → entering → …
// Extinguishing falls back through retreat → idle from any phase. Each phase
// owns its pending timers; changing phase (or unmounting) clears them, so
// no roast can outlive the fire that started it. `round` remounts the stick so
// every marshmallow starts its keyframes from scratch.
const EAT_MS = 260;
const RETREAT_MS = 260;

interface Ember {
  id: number;
  path: number;
}

export default function Campfire({ camera, dragging, suppressDirectionTracking = false, skyRef }: {
  camera: Camera | null;
  dragging: boolean;
  suppressDirectionTracking?: boolean;
  skyRef: RefObject<HTMLDivElement | null>;
}) {
  const [session, dispatch] = useReducer(campfireReducer, INITIAL_CAMPFIRE);
  const { fireOn, phase, round, eaten, outcome, timings, completion, directions } = session;
  const burnt = outcome === 'burnt';
  const marshmallow = useRef<HTMLDivElement>(null);
  const [flights, setFlights] = useState<MarshmallowMeteorFlight[]>([]);
  const finishFlight = useCallback((id: number) => setFlights(current => current.filter(flight => flight.id !== id)), []);
  const sessionRef = useRef(session);
  sessionRef.current = session;
  const { view } = useSkyDirection();
  const placement = camera ? projectCampfire(camera) : null;
  const visible = placement?.visible ?? false;
  const interactive = visible && !dragging;
  const frameRef = useRef({ camera, dragging, visible });
  frameRef.current = { camera, dragging, visible };
  const biteCameraRef = useRef<Camera | null>(null);
  const [pageVisible, setPageVisible] = useState(true);
  const notices = useAchievementStore(state => state.notices);
  const dismissNotice = useAchievementStore(state => state.dismissNotice);
  const lastCompletion = useRef(completion);
  const hintedRound = useRef(-1);
  const [embers, setEmbers] = useState<Ember[]>([]);
  const emberId = useRef(0);
  const [reducedMotion, setReducedMotion] = useState(false);
  const id = useId();
  const { touch, campfireChanged, fireClicked, tasteClicked, tasteCompleted } = useSkyHints();
  const firstReady = phase === 'ready' && eaten === 0;
  const starlightReleasedRef = useRef(false);
  const [autoIgniting, setAutoIgniting] = useState(() => hasCampfireArrival());
  const [hintShield, setHintShield] = useState<{ left: number; top: number; width: number; height: number } | null>(null);
  const hintShieldTimer = useRef(0);
  const placementRef = useRef(placement);
  placementRef.current = placement;

  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const query = window.matchMedia('(prefers-reduced-motion: reduce)');
    const update = () => setReducedMotion(query.matches);
    update();
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);

  const armHintShield = useCallback((kind: 'fire' | 'taste', el: HTMLElement | null) => {
    window.clearTimeout(hintShieldTimer.current);
    const rect = el?.getBoundingClientRect();
    const sky = skyRef.current?.getBoundingClientRect();
    if (rect && sky && rect.width > 0 && rect.height > 0) {
      const padLeft = 12;
      const padRight = 12;
      const padTop = 14;
      const padBottom = 6;
      setHintShield({
        left: rect.left - sky.left - padLeft,
        top: rect.top - sky.top - padTop,
        width: rect.width + padLeft + padRight,
        height: rect.height + padTop + padBottom,
      });
    } else {
      const current = placementRef.current;
      if (!current) return;
      const anchorX = kind === 'fire' ? current.x : current.x + 24 * current.scale;
      const anchorY = kind === 'fire' ? current.y - 62 * current.scale : current.y - 90 * current.scale;
      setHintShield({
        left: anchorX - 74,
        top: anchorY - 40,
        width: 148,
        height: 46,
      });
    }
    hintShieldTimer.current = window.setTimeout(() => setHintShield(null), 450);
  }, [skyRef]);

  useEffect(() => () => window.clearTimeout(hintShieldTimer.current), []);

  const { trailsBlocked, exploreBlocked } = (() => {
    if (!visible || !placement || !camera) return { trailsBlocked: false, exploreBlocked: false };
    const isNarrow = camera.width < 640;
    const inset = camera.width >= 1024
      ? Math.max(32, (camera.width - 1536) / 2 + 32)
      : camera.width >= 640
        ? Math.max(24, (camera.width - 1536) / 2 + 24)
        : 16;
    const hintTop = camera.height - (isNarrow ? 188 : 108);
    const hintBottom = camera.height - 44;
    const targetLeft = placement.x - Math.min(42 * placement.scale, 46);
    const targetRight = placement.x + (fireOn ? 70 : Math.min(42 * placement.scale, 46));
    const targetTop = placement.y - 108 * placement.scale;
    const targetBottom = placement.y;
    const verticalOverlap = targetTop <= hintBottom && targetBottom >= hintTop;
    const trailsLeft = inset - 8;
    const trailsRight = isNarrow ? camera.width / 2 - 48 : inset + 220;
    const exploreLeft = isNarrow ? camera.width / 2 + 48 : camera.width - inset - 268;
    const exploreRight = camera.width - inset + 8;
    return {
      trailsBlocked: verticalOverlap && targetLeft <= trailsRight && targetRight >= trailsLeft,
      exploreBlocked: verticalOverlap && targetLeft <= exploreRight && targetRight >= exploreLeft,
    };
  })();

  useEffect(() => {
    campfireChanged({
      visible: visible && pageVisible,
      fireOn,
      ready: firstReady,
      autoIgniting,
      trailsBlocked,
      exploreBlocked,
    });
  }, [visible, pageVisible, fireOn, firstReady, autoIgniting, trailsBlocked, exploreBlocked, campfireChanged]);

  // Honor one-shot campfire arrival from the homepage invitation card: ignite
  // gently once the entrance settles and the northern campfire is in view.
  useEffect(() => {
    if (!autoIgniting) return;
    if (fireOn) {
      clearCampfireArrival();
      setAutoIgniting(false);
      return;
    }
    if (dragging) {
      clearCampfireArrival();
      setAutoIgniting(false);
      return;
    }
    if (!camera) return;
    if (!visible) {
      clearCampfireArrival();
      setAutoIgniting(false);
      return;
    }
    if (!pageVisible) return;
    const delay = reducedMotion ? 40 : 760;
    const timer = window.setTimeout(() => {
      if (document.hidden || sessionRef.current.fireOn || !frameRef.current.visible || frameRef.current.dragging) return;
      clearCampfireArrival();
      setAutoIgniting(false);
      dispatch({ type: 'toggle' });
    }, delay);
    return () => window.clearTimeout(timer);
  }, [autoIgniting, fireOn, dragging, camera, visible, pageVisible, reducedMotion]);

  useEffect(() => () => {
    clearCampfireArrival();
    useAchievementStore.getState().clearNotices();
  }, []);

  useEffect(() => {
    const resize = () => setFlights(current => current.length ? [] : current);
    window.addEventListener('resize', resize);
    return () => window.removeEventListener('resize', resize);
  }, []);

  useEffect(() => {
    setFlights(current => current.length ? [] : current);
  }, [camera, dragging]);

  useEffect(() => {
    const update = () => {
      setPageVisible(!document.hidden);
      if (document.hidden) setFlights(current => current.length ? [] : current);
    };
    update();
    document.addEventListener('visibilitychange', update);
    return () => document.removeEventListener('visibilitychange', update);
  }, []);

  useEffect(() => {
    const facing = observationFacing(view);
    if (!fireOn || dragging || suppressDirectionTracking || !pageVisible || !camera || !facing || directions.includes(facing)) return;
    const timer = window.setTimeout(() => dispatch({ type: 'look', facing }), OBSERVATION_DWELL_MS);
    return () => window.clearTimeout(timer);
  }, [fireOn, dragging, suppressDirectionTracking, pageVisible, camera, view, directions]);

  useEffect(() => {
    if (!directions.length) return;
    const store = useAchievementStore.getState();
    const ids = store.discover({ type: 'look', directions });
    if (!ids.length) return;
    const discoveries = ids.map(id => ({ key: id, type: 'achievement' as const, id }));
    store.enqueueNotices(discoveries, sessionRef.current.eaten === 40);
  }, [directions]);

  useEffect(() => {
    const timers: number[] = [];
    const at = (fn: () => void, ms: number) => timers.push(window.setTimeout(fn, ms));

    if (!fireOn) {
      if (phase === 'retreat') at(() => dispatch({ type: 'idle' }), RETREAT_MS);
    } else if (phase === 'idle') {
      at(() => dispatch({ type: 'enter' }), sessionRef.current.timings.wait);
    } else if (phase === 'entering') {
      at(() => {
        const current = sessionRef.current;
        const store = useAchievementStore.getState();
        store.hydrate();
        const wishUnlocked = Boolean(store.record.unlocked['make-a-wish-at-the-marshmallowids']);
        dispatch({
          type: 'roast',
          roll: canHaveSpecialOutcome(current.eaten + 1) ? Math.random() : 0,
          pityRoll: Math.random(),
          wishUnlocked,
        });
      }, sessionRef.current.timings.enter);
    } else if (phase === 'roasting') {
      at(() => dispatch({ type: 'ready' }), sessionRef.current.timings.roast);
    } else if (phase === 'eating') {
      at(() => dispatch({ type: 'confirm' }), EAT_MS);
      at(() => dispatch({ type: 'enter' }), EAT_MS + roastTimings(sessionRef.current.eaten + 1).wait);
    }
    return () => timers.forEach((timer) => window.clearTimeout(timer));
  }, [fireOn, phase]);

  useEffect(() => {
    if (!completion || completion === lastCompletion.current) return;
    lastCompletion.current = completion;
    tasteCompleted();
    const sky = skyRef.current?.getBoundingClientRect();
    const currentFrame = frameRef.current;
    const canRelease = currentFrame.camera === biteCameraRef.current && !currentFrame.dragging && currentFrame.visible && !document.hidden;
    const flight = sky && canRelease
      ? createMarshmallowMeteor(round, completion.outcome, completion.origin, sky.width, sky.height)
      : null;
    if (flight) {
      starlightReleasedRef.current = true;
      setFlights(current => [...current, flight]);
    } else if (isStarlit(completion.outcome)) {
      if (!starlightReleasedRef.current) dispatch({ type: 'starlight-missed' });
      if (completion.outcome === 'fireball') dispatch({ type: 'fireball-missed' });
    }
    const store = useAchievementStore.getState();
    const ids = store.discover({ ...completion, meteorReleased: flight !== null });
    if (completion.eaten === 40) store.clearNonAchievementNotices();
    store.enqueueNotices(ids.map(id => ({ key: id, type: 'achievement' as const, id })));
  }, [completion, round, skyRef, tasteCompleted]);

  useEffect(() => {
    if (phase !== 'ready' || !burnt || hintedRound.current === round) return;
    hintedRound.current = round;
    if (sessionRef.current.eaten === 40) return;
    useAchievementStore.getState().enqueueNotices([{ key: `burnt-${round}`, type: 'burnt' }]);
  }, [phase, burnt, round]);

  useEffect(() => {
    if (reducedMotion) {
      setEmbers([]);
      return;
    }
    if (!fireOn) return;
    const timer = window.setInterval(() => {
      const next = emberId.current++;
      setEmbers((current) => [...current.slice(-2), { id: next, path: next % EMBER_PATHS.length }]);
    }, 2800);
    return () => window.clearInterval(timer);
  }, [fireOn, reducedMotion]);

  const setFire = (lit: boolean) => {
    clearCampfireArrival();
    setAutoIgniting(false);
    if (sessionRef.current.fireOn === lit) return;
    fireClicked(lit);
    useAchievementStore.getState().clearNonAchievementNotices();
    dispatch({ type: 'toggle' });
  };

  // Only a rested, fully roasted marshmallow counts; clicks during any other
  // phase (or a second bite mid-animation) are ignored.
  const eatMarshmallow = () => {
    if (sessionRef.current.phase !== 'ready' || !interactive) return;
    tasteClicked();
    const star = marshmallow.current?.querySelector<SVGCircleElement>('[data-launch-star]');
    const matrix = star?.getScreenCTM();
    const sky = skyRef.current?.getBoundingClientRect();
    const point = star && matrix ? new DOMPoint(star.cx.baseVal.value, star.cy.baseVal.value).matrixTransform(matrix) : null;
    const origin = point && sky ? { x: point.x - sky.left, y: point.y - sky.top } : null;
    biteCameraRef.current = camera;
    dispatch({ type: 'eat', origin });
  };

  const stopPropagation = (event: { stopPropagation(): void }) => event.stopPropagation();

  const toastLayout = ((): { style?: CSSProperties; align?: 'center' | 'right' | 'left' } => {
    if (!camera) return {};
    const isNarrow = camera.width < 640;
    const baseBottom = isNarrow ? 162 : 138;
    // Keep the notification fully inside short landscape sky viewports.
    const maxInSky = Math.max(12, Math.floor(camera.height - 64));
    if (!visible || !placement) {
      return { style: { bottom: Math.min(baseBottom, maxInSky) } };
    }
    const campfireTopFromBottom = Math.max(0, camera.height - (placement.y - 108 * placement.scale));
    const clearance = isNarrow ? 38 : 20;
    const desired = Math.max(baseBottom, Math.ceil(campfireTopFromBottom + clearance));
    if (desired > maxInSky) {
      const skyRect = skyRef.current?.getBoundingClientRect();
      const returnRect = skyRef.current?.querySelector('.sky-time-return')?.getBoundingClientRect();
      const returnElevated = Boolean(skyRect && returnRect && (skyRect.bottom - returnRect.top) > 52);
      const leftMinX = returnElevated && skyRect && returnRect
        ? Math.max(16, Math.ceil(returnRect.right - skyRect.left + 8))
        : 16;
      const countReserve = eaten > 0 ? 78 * placement.scale + 96 : 48 * placement.scale;
      const fireLeft = placement.x - countReserve;
      const fireRight = placement.x + 70 * placement.scale;
      const rightSpace = camera.width - 16 - fireRight;
      const leftSpace = fireLeft - leftMinX;
      // If neither horizontal flank fits a readable toast (e.g. narrow short landscape with
      // elevated return control + panned campfire), place it in the open top-center sky corridor.
      if (rightSpace < 100 && leftSpace < 100) {
        const gridRect = skyRef.current?.querySelector('.sky-guides-toggle')?.getBoundingClientRect();
        const achRect = skyRef.current?.querySelector('.campfire-log-trigger')?.getBoundingClientRect();
        const gridRight = skyRect && gridRect ? Math.ceil(gridRect.right - skyRect.left + 8) : 84;
        const achLeft = skyRect && achRect ? Math.floor(achRect.left - skyRect.left - 8) : camera.width - 126;
        const onRight = placement.x >= camera.width / 2;
        const bandLeft = onRight ? gridRight : Math.max(gridRight, Math.ceil(fireRight + 6));
        const bandRight = onRight ? Math.min(achLeft, Math.floor(placement.x - 36 * placement.scale)) : achLeft;
        const bandWidth = bandRight - bandLeft;
        if (bandWidth >= 100) {
          return {
            align: onRight ? 'left' : 'right',
            style: onRight
              ? { left: bandLeft, right: 'auto', top: 6, bottom: 'auto', transform: 'none', width: Math.min(220, bandWidth), textAlign: 'left' }
              : { left: 'auto', right: camera.width - bandRight, top: 6, bottom: 'auto', transform: 'none', width: Math.min(220, bandWidth), textAlign: 'right' },
          };
        }
        return {
          align: 'center',
          style: { left: gridRight, right: 'auto', top: 6, bottom: 'auto', transform: 'none', width: Math.max(100, achLeft - gridRight), textAlign: 'center' },
        };
      }
      const useRight = rightSpace >= 100 || rightSpace >= leftSpace;
      const availableWidth = Math.max(88, Math.min(220, Math.floor((useRight ? rightSpace : leftSpace) - 10)));
      const sideBottom = Math.min(maxInSky, Math.max(49, Math.floor((camera.height - 56) / 2)));
      return {
        align: useRight ? 'right' : 'left',
        style: useRight
          ? { left: 'auto', right: 16, transform: 'none', bottom: sideBottom, width: availableWidth, textAlign: 'right' }
          : { left: leftMinX, right: 'auto', transform: 'none', bottom: sideBottom, width: availableWidth, textAlign: 'left' },
      };
    }
    return { style: { bottom: Math.min(desired, maxInSky) } };
  })();

  const { notice: activeNotice, quiet: quietToast } = selectActiveAchievementNotice(notices, eaten);

  return (
    <>
      <AchievementToast message={activeNotice}
        style={toastLayout.style}
        align={toastLayout.align}
        quiet={quietToast}
        onDismiss={dismissNotice} />
      {flights.map(flight => <MarshmallowMeteor key={flight.id} flight={flight} onFinish={finishFlight} />)}
      {visible && !dragging && placement && <>
        <SkyHint kind="fire" className="campfire-discovery-hint"
          onActivate={el => { armHintShield('fire', el); setFire(true); }}
          onDismiss={el => armHintShield('fire', el)}
          actionLabel="Light campfire to roast"
          style={{ left: placement.x, top: placement.y - 62 * placement.scale }}>
          {`${touch ? 'Tap' : 'Click'} to roast`}
        </SkyHint>
        <SkyHint kind="taste" className="campfire-discovery-hint"
          onActivate={el => { armHintShield('taste', el); eatMarshmallow(); }}
          onDismiss={el => armHintShield('taste', el)}
          actionLabel="Taste roasted marshmallow"
          style={{ left: placement.x + 24 * placement.scale, top: placement.y - 90 * placement.scale }}>
          {`${touch ? 'Tap' : 'Click'} to taste`}
        </SkyHint>
        {hintShield && skyRef.current && createPortal(
          <div
            aria-hidden="true"
            className="campfire-hint-shield"
            style={hintShield}
            onPointerDown={stopPropagation}
            onPointerUp={stopPropagation}
            onPointerMove={stopPropagation}
            onPointerCancel={stopPropagation}
            onClick={stopPropagation}
          />,
          skyRef.current,
        )}
      </>}
      <div className="campfire-world" data-visible={visible} data-interactive={interactive}
        aria-hidden={!interactive}
        style={{ left: placement?.x ?? 0, top: placement?.y ?? 0,
          transform: `translate(-50%, -100%) scale(${placement?.scale ?? 1})`,
          visibility: visible ? 'visible' : 'hidden' }}>
      <div className="campfire-decoration" data-fire-on={fireOn} aria-hidden="true">
        <div className="campfire-shadow" />
        <div className="campfire-glow"><div className="campfire-glow-breathe" /></div>
        <div className="campfire-hint" />
        {eaten > 0 && (
          <div className="campfire-count" style={{ fontSize: 11 / (placement?.scale ?? 1) }}>
            {`Marshmallow${eaten > 1 ? 's' : ''} ${eaten}`}
          </div>
        )}
        <div className="campfire-body">
          <svg viewBox="0 0 140 110" className="campfire-art" focusable="false">
            <defs>
              <linearGradient id={`${id}-wood`} x1="0" y1="0" x2="0.4" y2="1">
                <stop offset="0" stopColor="#453d44" />
                <stop offset="1" stopColor="#221f2e" />
              </linearGradient>
              <linearGradient id={`${id}-flame`} x1="0" y1="1" x2="0.1" y2="0">
                <stop offset="0" stopColor="#e5c396" stopOpacity="0.88" />
                <stop offset="0.35" stopColor="#cf9a6b" stopOpacity="0.8" />
                <stop offset="0.75" stopColor="#ad7753" stopOpacity="0.48" />
                <stop offset="1" stopColor="#b98e6b" stopOpacity="0.08" />
              </linearGradient>
              <linearGradient id={`${id}-core`} x1="0" y1="1" x2="0" y2="0">
                <stop offset="0" stopColor="#eed7ad" stopOpacity="0.83" />
                <stop offset="1" stopColor="#d0a67c" stopOpacity="0.16" />
              </linearGradient>
              <filter id={`${id}-soft`} x="-25%" y="-15%" width="150%" height="130%">
                <feGaussianBlur stdDeviation="0.55" />
              </filter>
            </defs>
            <g fill={`url(#${id}-wood)`} stroke="#4a4142" strokeWidth="0.75">
              <path d="M28 102 31 95Q33 93 40 94L104 97Q112 98 111 104Q66 108 28 102Z" />
              <path d="M36 97 38 91Q43 88 50 89L102 84Q109 84 110 88L111 93Q70 101 36 97Z" />
              <path d="M50 91Q47 87 51 85L92 100 88 105Q68 99 50 91Z" />
            </g>
            <g stroke="#66534b" strokeWidth="0.6" opacity="0.55" fill="none">
              <path d="m38 96 44 3m-30-2 38 2m-32-1 42-9m-30-1 14 9" />
              <ellipse cx="108" cy="100.5" rx="3.4" ry="4.1" transform="rotate(-14 108 100.5)" />
              <ellipse cx="109" cy="90" rx="3" ry="3.6" transform="rotate(-10 109 90)" />
              <ellipse cx="89" cy="102" rx="2.6" ry="3.1" transform="rotate(58 89 102)" />
            </g>
            <g fill="#6e5a4c" opacity="0.5">
              <ellipse cx="108" cy="100.5" rx="2.2" ry="2.8" transform="rotate(-14 108 100.5)" />
              <ellipse cx="109" cy="90" rx="1.9" ry="2.4" transform="rotate(-10 109 90)" />
            </g>
            <g className="campfire-coals" fill="#e09a5b">
              <circle cx="62" cy="98" r="1.4" /><circle cx="71" cy="99" r="1.1" /><circle cx="54" cy="97" r="1.0" />
              <circle cx="67" cy="95.5" r="1.2" /><circle cx="77" cy="96.5" r="0.95" />
            </g>
            <g className="campfire-log-highlight" fill="none" stroke="#d6b28b" strokeWidth="0.85" strokeLinecap="round">
              <path d="M31 95Q33 93 40 94L104 97M38 91Q43 88 50 89L102 84Q109 84 110 88M51 85 92 100" />
            </g>
            <g className="campfire-log-light" fill="none" stroke="#ba8d62" strokeWidth="0.9">
              <path d="m42 96 40 2m-24 0 34-3m-40 5 24 2m6-9 30-4" />
            </g>
            <g className="campfire-flames" filter={`url(#${id}-soft)`}>
              <g className="campfire-flame-breathe">
                <path fill={`url(#${id}-flame)`} d="M57 97C45 94 42 84 47 74C51 66 49 60 54 55C52 65 60 69 62 77C65 86 65 93 61 98Z" />
                <path fill={`url(#${id}-flame)`} d="M84 96C95 92 94 82 90 73C87 66 88 61 85 56C86 66 78 69 76 76C73 85 74 92 78 97Z" />
                <path className="campfire-flame-tip" fill={`url(#${id}-flame)`} d="M70 98C46 96 40 79 50 63C58 50 56 41 63 31C61 46 74 51 78 62C85 75 93 86 86 96Z" />
                <path fill={`url(#${id}-core)`} d="M70 97C61 95 58 85 64 75C68 67 66 59 70 52C69 62 77 66 78 74C80 85 78 93 74 97Z" />
              </g>
            </g>
          </svg>
          {phase !== 'idle' && (
            <div
              key={round}
              ref={marshmallow}
              className={`campfire-marshmallow m-${phase}${reducedMotion ? ' m-reduced' : ''}`}
              style={{ '--marshmallow-enter-ms': `${timings.enter}ms`, '--marshmallow-roast-ms': `${timings.roast}ms` } as CSSProperties}
              data-outcome={outcome}
              data-burnt={burnt}
              data-first={eaten === 0}
            >
              <svg viewBox="0 0 90 44" focusable="false" aria-hidden="true">
                <defs>
                  <radialGradient id={`${id}-caramel`} cx="0.35" cy="0.3" r="0.9">
                    <stop offset="0" stopColor="#b97b46" />
                    <stop offset="0.6" stopColor="#c99a63" stopOpacity="0.85" />
                    <stop offset="1" stopColor="#c99a63" stopOpacity="0" />
                  </radialGradient>
                </defs>
                <line x1="88" y1="5" x2="30" y2="28" stroke="#8a6b4f" strokeWidth="2" strokeLinecap="round" />
                <g className="campfire-marshmallow-body">
                  <ellipse cx="26" cy="30" rx="8" ry="9.5" fill="#f4eee4" stroke="#d8cfc2" strokeWidth="0.7" />
                  <ellipse className="campfire-marshmallow-cream" cx="26" cy="30" rx="8" ry="9.5" fill="#e8d6b4" opacity="0" />
                  <ellipse className="campfire-marshmallow-caramel" cx="23" cy="27" rx="5.2" ry="6.2" fill={`url(#${id}-caramel)`} opacity="0" />
                  {burnt && <ellipse className="campfire-marshmallow-burnt" cx="22" cy="28" rx="3.8" ry="5" fill="#70492f" opacity="0" />}
                  <ellipse className="campfire-marshmallow-highlight" cx="26" cy="30" rx="8" ry="9.5" fill="none" stroke="#f5d6aa" strokeWidth="1.05" />
                  {isStarlit(outcome) && <g className={`campfire-starlight ${outcome === 'fireball' ? 'campfire-starlight-rare' : ''}`}>
                    {outcome === 'fireball' ? <>
                      <circle cx="25" cy="27" r="4.5" fill="#e9c995" opacity="0.18" />
                      <path d="M25 22.5 26 26 29.5 27 26 28 25 31.5 24 28 20.5 27 24 26Z" fill="#fff7dd" opacity="0.92" />
                      <circle data-launch-star cx="25" cy="27" r="1.1" fill="#fffdf1" />
                    </> : <>
                      <path d="M23 24V28M21 26H25" stroke="#f2f5ff" strokeWidth="0.55" opacity="0.6" />
                      <circle data-launch-star cx="23" cy="26" r="0.75" fill="#f2f5ff" opacity="0.7" />
                      <circle cx="28" cy="31" r="0.6" fill="#dbe8ff" opacity="0.5" />
                      <circle cx="22" cy="34" r="0.45" fill="#edf2ff" opacity="0.45" />
                    </>}
                  </g>}
                </g>
                {burnt && <path className="campfire-marshmallow-smoke" d="M24 19C20 15 27 12 23 8C21 6 23 3 25 1" fill="none" stroke="#94a3b8" strokeWidth="0.6" opacity="0" />}
              </svg>
            </div>
          )}
          {embers.map((ember) => {
            const path = EMBER_PATHS[ember.path];
            return (
              <span
                key={ember.id}
                className="campfire-ember"
                style={{ left: path.left, '--ember-drift': path.drift, '--ember-rise': path.rise } as CSSProperties}
                onAnimationEnd={() => setEmbers((current) => current.filter(({ id }) => id !== ember.id))}
              />
            );
          })}
        </div>
      </div>
      {/* Absorb eager clicks over the marshmallow zone while waiting, entering,
          or roasting so they never fall through to extinguish the fire beneath. */}
      {fireOn && (phase === 'idle' || phase === 'entering' || phase === 'roasting') && (
        <div
          aria-hidden="true"
          className="campfire-eat campfire-eat-shield"
          onPointerDown={stopPropagation}
          onPointerUp={stopPropagation}
          onPointerMove={stopPropagation}
          onPointerLeave={stopPropagation}
          onClick={stopPropagation}
        />
      )}
      {/* Stays mounted (disabled) through the bite animation so a fast
          second click lands here instead of the fire toggle beneath. */}
      {(phase === 'ready' || phase === 'eating') && (
        <button
          type="button"
          className="campfire-eat"
          aria-label="Eat roasted marshmallow"
          disabled={phase === 'eating' || !interactive}
          onPointerDown={stopPropagation}
          onPointerUp={stopPropagation}
          onPointerMove={stopPropagation}
          onPointerLeave={stopPropagation}
          onClick={(event) => {
            event.stopPropagation();
            eatMarshmallow();
          }}
        />
      )}
      <button
        type="button"
        className="campfire-toggle"
        aria-label={fireOn ? 'Extinguish campfire' : 'Light campfire'}
        aria-pressed={fireOn}
        disabled={!interactive}
        onPointerDown={(event) => event.stopPropagation()}
        onPointerUp={(event) => event.stopPropagation()}
        onPointerMove={(event) => event.stopPropagation()}
        onPointerLeave={(event) => event.stopPropagation()}
        onClick={(event) => {
          event.stopPropagation();
          setFire(!sessionRef.current.fireOn);
        }}
      />
      </div>
    </>
  );
}
