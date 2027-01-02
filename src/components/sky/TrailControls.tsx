'use client';

import { useRef, type CSSProperties } from 'react';
import { ChevronRight, FastForward, RotateCcw, X } from 'lucide-react';
import { SPEED_MAX, SPEED_START } from '@/lib/sky/star-trails';
import { SkyHint, useSkyHints } from './SkyHints';

export interface ActiveShowerHud {
  name: string;
  speed: number;
  staticMode: boolean;
  settled: boolean;
  meteorCount: number;
  nextShowerName: string | null;
}

interface TrailControlsProps {
  holding: boolean;
  coasting: boolean;
  speed: number | null;
  offsetLabel: string | null;
  reduced: boolean;
  preview?: boolean;
  shower?: ActiveShowerHud | null;
  onNextShower?: () => void;
  onStopShower?: () => void;
  onHoldStart: () => boolean;
  onHoldEnd: (allowCoast: boolean) => void;
  onReturnNow: () => void;
  onBackToLive: () => void;
}

function speedText(speed: number): string {
  return `${Math.round(speed / 10) * 10}`;
}

function speedProgress(speed: number | null): number {
  if (!speed || speed <= SPEED_START) return 0.08;
  const ratio = Math.log2(Math.min(SPEED_MAX, speed) / SPEED_START) / Math.log2(SPEED_MAX / SPEED_START);
  return Math.max(0.08, Math.min(1, ratio));
}

/**
 * Time-travel controls for the Look Up sky: tap at night for a smooth star-trail
 * preview, or hold to fast-forward continuously across hours and twilight.
 * Enter and Space follow the same curve; screen-reader clicks trigger a short night preview.
 */
export default function TrailControls({
  holding,
  coasting,
  speed,
  offsetLabel,
  reduced,
  preview,
  shower = null,
  onNextShower,
  onStopShower,
  onHoldStart,
  onHoldEnd,
  onReturnNow,
  onBackToLive,
}: TrailControlsProps) {
  const { touch, polarisVisible, canStartTrails, trailStarted } = useSkyHints();
  const suppressGestureRef = useRef<'pointer' | 'Enter' | ' ' | null>(null);
  const resetLabel = preview ? 'Reset preview' : 'Back to now';
  const active = holding || coasting;
  const stop = (event: { stopPropagation(): void }) => event.stopPropagation();
  const start = () => {
    if (holding || !canStartTrails || shower) return;
    if (onHoldStart()) trailStarted(reduced);
  };

  if (shower) {
    const statusMeta = shower.staticMode
      ? null
      : shower.settled
        ? `${shower.meteorCount} ${shower.meteorCount === 1 ? 'meteor' : 'meteors'}`
        : `${shower.speed}×`;
    return (
      <div
        className="sky-time-travel"
        data-shower-controls=""
        onPointerDown={stop}
        onPointerUp={stop}
        onPointerMove={stop}
        onClick={stop}
        onContextMenu={event => event.preventDefault()}
      >
        <div className="sky-shower-controls">
          <div className="sky-shower-status" role="status">
            <span className="sky-shower-name">{shower.name}</span>
            {statusMeta && <span className="sky-shower-meta">{statusMeta}</span>}
          </div>
          <div className="sky-shower-actions">
            {onNextShower && shower.nextShowerName && (
              <button
                type="button"
                className="sky-tool-button sky-shower-next"
                title={`Watch ${shower.nextShowerName}`}
                aria-label={`Next meteor shower: ${shower.nextShowerName}`}
                onClick={() => onNextShower()}
              >
                <span className="sky-shower-next-full">Next shower</span>
                <span className="sky-shower-next-short">Next</span>
                <ChevronRight size={14} aria-hidden="true" />
              </button>
            )}
            <button
              type="button"
              className="sky-tool-button sky-shower-stop"
              onClick={() => onStopShower?.()}
            >
              <X size={14} aria-hidden="true" />
              <span>{shower.staticMode || shower.settled ? 'Done' : 'Stop'}</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      className="sky-time-travel"
      data-reduced={reduced ? '' : undefined}
      onPointerDown={stop}
      onPointerUp={stop}
      onPointerMove={stop}
      onClick={stop}
      onContextMenu={event => event.preventDefault()}
    >
      <button
        type="button"
        className={`sky-tool-button sky-time-button${holding ? ' is-holding' : ''}${coasting ? ' is-coasting' : ''}`}
        style={active ? ({ '--trail-progress': `${speedProgress(speed)}` } as CSSProperties) : undefined}
        aria-pressed={reduced ? undefined : holding}
        aria-label={reduced ? undefined : `Star trails. ${touch ? 'Tap' : 'Click'} at night for a short exposure, or hold to fast-forward the sky.`}
        onClick={event => {
          if (suppressGestureRef.current !== null) {
            suppressGestureRef.current = null;
            return;
          }
          if (reduced) {
            start();
            return;
          }
          // Support assistive-technology virtual clicks that bypass pointer/key hold events.
          if (event.detail === 0 && !holding && !coasting && canStartTrails) {
            if (onHoldStart()) {
              trailStarted(false);
              onHoldEnd(true);
            }
          }
        }}
        onPointerDown={event => {
          if (event.button !== 0 || !event.isPrimary) return;
          if (reduced) {
            suppressGestureRef.current = null;
            return;
          }
          suppressGestureRef.current = 'pointer';
          event.preventDefault();
          event.currentTarget.setPointerCapture(event.pointerId);
          start();
        }}
        onPointerUp={event => {
          if (event.button !== 0 || !event.isPrimary) return;
          if (holding) onHoldEnd(true);
        }}
        onPointerCancel={event => {
          if (!event.isPrimary) return;
          if (suppressGestureRef.current === 'pointer') suppressGestureRef.current = null;
          if (holding) onHoldEnd(false);
        }}
        onLostPointerCapture={() => { if (holding) onHoldEnd(false); }}
        onBlur={() => {
          suppressGestureRef.current = null;
          if (holding) onHoldEnd(false);
        }}
        onKeyDown={event => {
          if (event.key !== 'Enter' && event.key !== ' ') return;
          // Preserve suppression across OS key-repeat events if reduced motion turned on mid-hold.
          if (suppressGestureRef.current === event.key && event.repeat) {
            event.preventDefault();
            return;
          }
          if (reduced) {
            if (event.repeat) {
              event.preventDefault();
              return;
            }
            suppressGestureRef.current = null;
            return;
          }
          event.preventDefault();
          if (event.repeat || holding) return;
          suppressGestureRef.current = event.key;
          start();
        }}
        onKeyUp={event => {
          if (event.key !== 'Enter' && event.key !== ' ') return;
          if (suppressGestureRef.current === event.key) {
            event.preventDefault();
            suppressGestureRef.current = null;
            if (holding) onHoldEnd(true);
            return;
          }
          if (reduced) return;
          event.preventDefault();
          if (holding) onHoldEnd(true);
        }}
      >
        <FastForward size={16} aria-hidden="true" className="sky-time-icon" />
        <span>{reduced ? 'Show 1 hour of trails' : active && speed ? `${speedText(speed)}×` : 'Star trails'}</span>
        {!reduced && active && <span className="sky-time-charge" aria-hidden="true" />}
      </button>
      <SkyHint kind="trails" className="sky-discovery-hint--trails">
        {reduced
          ? `${touch ? 'Tap' : 'Click'} for trails`
          : polarisVisible
            ? 'Which star barely moves?'
            : 'Hold to watch time pass.'}
      </SkyHint>
      <SkyHint kind="holdMore" className="sky-discovery-hint--trails">
        Hold to keep going
      </SkyHint>
      {!active && (offsetLabel || preview) && (
        <div className="sky-time-offset">
          {offsetLabel && <span className="sky-time-pill" role="status">{offsetLabel}</span>}
          <button type="button" className="sky-tool-button sky-time-return" onClick={offsetLabel ? onReturnNow : onBackToLive}>
            <RotateCcw size={14} aria-hidden="true" />
            <span>{offsetLabel ? resetLabel : 'Back to live'}</span>
          </button>
        </div>
      )}
    </div>
  );
}
