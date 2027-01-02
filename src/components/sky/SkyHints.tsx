'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { X } from 'lucide-react';
import './sky-hints.css';

export type HintKind = 'taste' | 'fire' | 'holdMore' | 'trails' | 'explore';
type LearnKind = 'fire' | 'taste' | 'trails' | 'drag' | 'pin' | 'trails-hold';
type CampfireState = {
  visible: boolean;
  fireOn: boolean;
  ready: boolean;
  autoIgniting?: boolean;
  trailsBlocked?: boolean;
  exploreBlocked?: boolean;
};

const LEARNED_PREFIX = 'stars-above-learned-';
const LEGACY_EXPLORE_KEY = `${LEARNED_PREFIX}explore`;
const HOLD_MORE_MS = 5_000;
const MOBILE_PRIORITY: readonly HintKind[] = ['taste', 'fire', 'holdMore', 'trails', 'explore'];

interface SkyHintsValue {
  visibleHints: readonly HintKind[];
  touch: boolean;
  dragged: boolean;
  polarisVisible: boolean;
  nightSky: boolean;
  canStartTrails: boolean;
  dismissHint: (kind: HintKind) => void;
  trailStarted: (reduced: boolean) => void;
  trailDemoCompleted: (night: boolean) => void;
  campfireChanged: (state: CampfireState) => void;
  fireClicked: (lighting: boolean) => void;
  tasteClicked: () => void;
  tasteCompleted: () => void;
  exploreCompleted: () => void;
}

const SkyHintsContext = createContext<SkyHintsValue>({
  visibleHints: [],
  touch: false,
  dragged: false,
  polarisVisible: false,
  nightSky: false,
  canStartTrails: true,
  dismissHint: () => {},
  trailStarted: () => {},
  trailDemoCompleted: () => {},
  campfireChanged: () => {},
  fireClicked: () => {},
  tasteClicked: () => {},
  tasteCompleted: () => {},
  exploreCompleted: () => {},
});

export function useSkyHints() {
  return useContext(SkyHintsContext);
}

export function SkyHintsProvider({
  ready,
  skyHeight = null,
  holding,
  coasting = false,
  dragging,
  polarisVisible = false,
  nightSky = false,
  panelOpen = false,
  children,
}: {
  ready: boolean;
  skyHeight?: number | null;
  holding: boolean;
  coasting?: boolean;
  dragging: boolean;
  polarisVisible?: boolean;
  nightSky?: boolean;
  panelOpen?: boolean;
  children: ReactNode;
}) {
  const [loaded, setLoaded] = useState(false);
  const [settled, setSettled] = useState(false);
  const [touch, setTouch] = useState(false);
  const [narrow, setNarrow] = useState(false);
  const [reduced, setReduced] = useState(false);
  const [pageVisible, setPageVisible] = useState(false);
  const [campfire, setCampfire] = useState<CampfireState>({
    visible: false,
    fireOn: false,
    ready: false,
    autoIgniting: false,
    trailsBlocked: false,
    exploreBlocked: false,
  });
  const [learned, setLearned] = useState<Record<LearnKind, boolean>>({
    fire: false,
    taste: false,
    trails: false,
    drag: false,
    pin: false,
    'trails-hold': false,
  });
  const [dismissed, setDismissed] = useState<Partial<Record<HintKind, boolean>>>({});
  const [holdMoreActive, setHoldMoreActive] = useState(false);

  const learnedRef = useRef(learned);
  learnedRef.current = learned;
  const activityRef = useRef({ ready, holding, dragging });
  activityRef.current = { ready, holding, dragging };
  const holdMoreTimer = useRef(0);

  const learn = useCallback((kind: LearnKind) => {
    if (learnedRef.current[kind]) return;
    setLearned(current => (current[kind] ? current : { ...current, [kind]: true }));
    try { window.localStorage.setItem(`${LEARNED_PREFIX}${kind}`, '1'); }
    catch { /* Learning remains recorded for this visit. */ }
  }, []);

  useEffect(() => {
    const initial: Record<LearnKind, boolean> = {
      fire: false,
      taste: false,
      trails: false,
      drag: false,
      pin: false,
      'trails-hold': false,
    };
    for (const kind of ['fire', 'taste', 'trails', 'drag', 'pin', 'trails-hold'] as const) {
      try { initial[kind] = window.localStorage.getItem(`${LEARNED_PREFIX}${kind}`) === '1'; }
      catch { /* Keep defaults when storage is unavailable. */ }
    }
    try {
      // Legacy storage recorded dragging under "explore"; preserve it as prior drag knowledge without hiding star-pinning guidance.
      if (window.localStorage.getItem(LEGACY_EXPLORE_KEY) === '1') initial.drag = true;
    } catch { /* Keep defaults when storage is unavailable. */ }
    setLearned(initial);
    setLoaded(true);

    const touchQuery = window.matchMedia('(pointer: coarse)');
    const narrowQuery = window.matchMedia('(max-width: 639px)');
    const reducedQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    const updateMedia = () => {
      setTouch(touchQuery.matches);
      setNarrow(narrowQuery.matches);
      setReduced(reducedQuery.matches);
    };
    updateMedia();
    touchQuery.addEventListener('change', updateMedia);
    narrowQuery.addEventListener('change', updateMedia);
    reducedQuery.addEventListener('change', updateMedia);

    const updateVisibility = () => setPageVisible(!document.hidden);
    updateVisibility();
    document.addEventListener('visibilitychange', updateVisibility);
    return () => {
      touchQuery.removeEventListener('change', updateMedia);
      narrowQuery.removeEventListener('change', updateMedia);
      reducedQuery.removeEventListener('change', updateMedia);
      document.removeEventListener('visibilitychange', updateVisibility);
    };
  }, []);

  useEffect(() => {
    if (!loaded || !ready || !pageVisible || settled) return;
    const timer = window.setTimeout(() => {
      if (!document.hidden) setSettled(true);
    }, 900);
    return () => window.clearTimeout(timer);
  }, [loaded, ready, pageVisible, settled]);

  useEffect(() => {
    if (!holding && !coasting && !reduced) return;
    setHoldMoreActive(false);
    window.clearTimeout(holdMoreTimer.current);
  }, [holding, coasting, reduced]);

  useEffect(() => {
    if (!holding) return;
    const timer = window.setTimeout(() => {
      learn('trails');
      learn('trails-hold');
    }, 850);
    return () => window.clearTimeout(timer);
  }, [holding, learn]);

  useEffect(() => {
    if (dragging) learn('drag');
  }, [dragging, learn]);

  useEffect(() => () => {
    window.clearTimeout(holdMoreTimer.current);
  }, []);

  const dismissHint = useCallback((kind: HintKind) => {
    if (kind === 'holdMore') {
      window.clearTimeout(holdMoreTimer.current);
      setHoldMoreActive(false);
    }
    setDismissed(current => (current[kind] ? current : { ...current, [kind]: true }));
  }, []);

  const trailStarted = useCallback((reduced: boolean) => {
    if (!activityRef.current.ready || activityRef.current.dragging) return;
    window.clearTimeout(holdMoreTimer.current);
    setHoldMoreActive(false);
    if (reduced) {
      learn('trails');
      learn('trails-hold');
    }
  }, [learn]);

  const trailDemoCompleted = useCallback((night: boolean) => {
    learn('trails');
    if (!night || learnedRef.current['trails-hold']) return;
    window.clearTimeout(holdMoreTimer.current);
    setDismissed(current => (current.holdMore ? { ...current, holdMore: false } : current));
    setHoldMoreActive(true);
    holdMoreTimer.current = window.setTimeout(() => setHoldMoreActive(false), HOLD_MORE_MS);
  }, [learn]);

  const campfireChanged = useCallback((next: CampfireState) => {
    setCampfire(current => (
      current.visible === next.visible &&
      current.fireOn === next.fireOn &&
      current.ready === next.ready &&
      Boolean(current.autoIgniting) === Boolean(next.autoIgniting) &&
      Boolean(current.trailsBlocked) === Boolean(next.trailsBlocked) &&
      Boolean(current.exploreBlocked) === Boolean(next.exploreBlocked)
        ? current
        : next
    ));
  }, []);

  const fireClicked = useCallback((lighting: boolean) => {
    if (lighting) learn('fire');
  }, [learn]);

  const tasteClicked = useCallback(() => {
    setDismissed(current => (current.taste ? current : { ...current, taste: true }));
  }, []);

  const tasteCompleted = useCallback(() => {
    learn('taste');
  }, [learn]);

  const exploreCompleted = useCallback(() => {
    learn('pin');
  }, [learn]);

  const visibleHints = useMemo<readonly HintKind[]>(() => {
    if (!loaded || !settled || !ready || !pageVisible || dragging || holding || coasting || panelOpen) return [];
    if (skyHeight !== null && skyHeight < 220) return [];
    const eligible: HintKind[] = [];
    if (!learned.taste && !dismissed.taste && campfire.visible && campfire.ready) {
      eligible.push('taste');
    }
    if (!learned.fire && !dismissed.fire && campfire.visible && !campfire.fireOn && !campfire.autoIgniting) {
      eligible.push('fire');
    }
    if (holdMoreActive && nightSky && !reduced && !dismissed.holdMore && !campfire.trailsBlocked) {
      eligible.push('holdMore');
    } else if (!learned.trails && !dismissed.trails && !campfire.trailsBlocked &&
      !(narrow && campfire.visible && campfire.fireOn && !learned.taste)) {
      eligible.push('trails');
    }
    const exploreAllowedWhileBurning = !narrow || learned.drag;
    if ((learned.taste || learned.trails || learned.drag) && !learned.pin && !dismissed.explore &&
      (exploreAllowedWhileBurning || !(campfire.visible && campfire.fireOn)) && !campfire.exploreBlocked) {
      eligible.push('explore');
    }
    if (!narrow) return eligible;
    const first = MOBILE_PRIORITY.find(kind => eligible.includes(kind));
    return first ? [first] : [];
  }, [
    loaded,
    settled,
    ready,
    skyHeight,
    pageVisible,
    dragging,
    holding,
    coasting,
    panelOpen,
    learned,
    dismissed,
    campfire,
    holdMoreActive,
    nightSky,
    narrow,
    reduced,
  ]);

  const value = useMemo(() => ({
    visibleHints,
    touch,
    dragged: learned.drag,
    polarisVisible,
    nightSky,
    canStartTrails: ready && !dragging,
    dismissHint,
    trailStarted,
    trailDemoCompleted,
    campfireChanged,
    fireClicked,
    tasteClicked,
    tasteCompleted,
    exploreCompleted,
  }), [
    visibleHints,
    touch,
    learned.drag,
    polarisVisible,
    nightSky,
    ready,
    dragging,
    dismissHint,
    trailStarted,
    trailDemoCompleted,
    campfireChanged,
    fireClicked,
    tasteClicked,
    tasteCompleted,
    exploreCompleted,
  ]);

  return <SkyHintsContext.Provider value={value}>{children}</SkyHintsContext.Provider>;
}

export function SkyHint({
  kind,
  children,
  className = '',
  style,
  onActivate,
  onDismiss,
  actionLabel,
}: {
  kind: HintKind;
  children: ReactNode;
  className?: string;
  style?: CSSProperties;
  onActivate?: (el: HTMLElement | null) => void;
  onDismiss?: (el: HTMLElement | null) => void;
  actionLabel?: string;
}) {
  const { visibleHints, dismissHint } = useSkyHints();
  const containerRef = useRef<HTMLDivElement>(null);
  if (!visibleHints.includes(kind)) return null;
  const textLabel = typeof children === 'string' ? children : 'Sky hint';
  const stop = (event: { stopPropagation(): void }) => event.stopPropagation();

  if (onActivate) {
    return (
      <div
        ref={containerRef}
        className={`sky-discovery-hint ${className}`}
        data-hint-kind={kind}
        style={style}
        onPointerDown={stop}
        onPointerUp={stop}
        onPointerMove={stop}
        onPointerCancel={stop}
        onClick={stop}
      >
        <button
          type="button"
          className="sky-discovery-hint-action"
          aria-label={actionLabel ?? textLabel}
          onClick={event => {
            event.stopPropagation();
            onActivate(containerRef.current);
          }}
        >
          {children}
        </button>
        <button
          type="button"
          className="sky-discovery-hint-close"
          aria-label={`Dismiss ${textLabel} hint`}
          onClick={event => {
            event.stopPropagation();
            onDismiss?.(containerRef.current);
            dismissHint(kind);
          }}
        >
          <X size={12} strokeWidth={1.75} aria-hidden="true" />
        </button>
      </div>
    );
  }

  const accessibleNote = /[.!?]$/.test(textLabel) ? textLabel : `${textLabel}.`;

  return (
    <div
      ref={containerRef}
      className={`sky-discovery-hint ${className}`}
      data-hint-kind={kind}
      style={style}
      onPointerDown={stop}
      onPointerUp={stop}
      onPointerMove={stop}
      onPointerCancel={stop}
      onClick={stop}
    >
      <button
        type="button"
        className="sky-discovery-hint-action sky-discovery-hint-note"
        aria-label={`${accessibleNote} Dismiss hint`}
        onClick={event => {
          event.stopPropagation();
          onDismiss?.(containerRef.current);
          dismissHint(kind);
        }}
      >
        <span>{children}</span>
        <X size={12} strokeWidth={1.75} className="sky-discovery-hint-note-x" aria-hidden="true" />
      </button>
    </div>
  );
}
