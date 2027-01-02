'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { Sparkles } from 'lucide-react';
import { ACHIEVEMENTS, type AchievementId } from '@/lib/achievements/definitions';
import { useAchievementStore } from '@/lib/stores/achievementStore';
import AchievementIcon from './AchievementIcon';
import './campfire-log.css';

export default function CampfireLog({
  skyHeight,
  onOpenChange,
  showerPreviewLabel,
  showerActive = false,
  onWatchMeteorShower,
  onStopMeteorShower,
}: {
  skyHeight?: number;
  onOpenChange?: (open: boolean) => void;
  showerPreviewLabel?: string | null;
  showerActive?: boolean;
  onWatchMeteorShower?: () => void;
  onStopMeteorShower?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [selectedId, setSelectedId] = useState<AchievementId | null>(null);
  const record = useAchievementStore(state => state.record);
  const hydrated = useAchievementStore(state => state.hydrated);
  const wrapper = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const selection = useRef<HTMLElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const reduced = useReducedMotion();
  const id = useId();
  const close = useCallback(() => { setOpen(false); trigger.current?.focus({ preventScroll: true }); }, []);

  useEffect(() => { onOpenChange?.(open); }, [open, onOpenChange]);

  useEffect(() => { useAchievementStore.getState().hydrate(); }, []);
  useEffect(() => {
    if (!open) return;
    closeButton.current?.focus({ preventScroll: true });
    const outside = (event: globalThis.PointerEvent) => {
      if (!wrapper.current?.contains(event.target as Node)) close();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      close();
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape, true);
    return () => { document.removeEventListener('pointerdown', outside); document.removeEventListener('keydown', escape, true); };
  }, [open, close]);

  const effectiveSelectedId = selectedId ?? record.recentId;
  const selectedAchievement = effectiveSelectedId ? ACHIEVEMENTS.find(a => a.id === effectiveSelectedId) ?? null : null;
  const selectedUnlocked = selectedAchievement && record.unlocked[selectedAchievement.id] ? selectedAchievement : null;
  const selectedLocked = selectedAchievement && !record.unlocked[selectedAchievement.id] ? selectedAchievement : null;
  const unlockedCount = Object.keys(record.unlocked).length;
  const stop = (event: { stopPropagation(): void }) => event.stopPropagation();
  const selectDiscovery = (achievementId: AchievementId) => {
    setSelectedId(achievementId);
    if (panel.current && panel.current.scrollTop > 0) {
      panel.current.scrollTo({ top: 0, behavior: reduced ? 'auto' : 'smooth' });
      selection.current?.focus({ preventScroll: true });
    }
  };
  return (
    <div ref={wrapper} className="campfire-log-control" onPointerDown={stop} onPointerUp={stop}
      onPointerMove={stop} onPointerLeave={stop} onClick={stop} onWheel={stop}>
      <button ref={trigger} type="button" className="campfire-log-trigger" aria-expanded={open}
        aria-label="Achievements" aria-describedby={hydrated ? `${id}-progress` : undefined}
        aria-controls={`${id}-panel`} aria-haspopup="dialog"
        onClick={() => {
          if (open) close();
          else { setSelectedId(record.recentId); setOpen(true); }
        }}>
        <span>Achievements</span>
        {hydrated && (
          <span className="campfire-log-progress" data-has-unlocks={unlockedCount > 0} aria-hidden="true">
            {`${unlockedCount}/${ACHIEVEMENTS.length}`}
          </span>
        )}
      </button>
      {hydrated && (
        <span id={`${id}-progress`} className="sr-only">
          {`${unlockedCount} of ${ACHIEVEMENTS.length} discovered`}
        </span>
      )}
      <AnimatePresence>
        {open && (
          <motion.div ref={panel} id={`${id}-panel`} role="dialog" aria-modal="false" aria-labelledby={`${id}-title`}
            className="campfire-log"
            data-compact={skyHeight !== undefined && skyHeight < 680 ? 'true' : undefined}
            style={skyHeight ? { maxHeight: Math.min(440, skyHeight * 0.65) } : undefined}
            initial={{ opacity: 0, y: reduced ? 0 : -3 }} animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: reduced ? 0 : -3 }} transition={{ duration: reduced ? 0 : 0.18 }}>
            <header className="campfire-log-header">
              <h2 id={`${id}-title`}>Campfire Log</h2>
              <span className="campfire-log-total">{unlockedCount} / {ACHIEVEMENTS.length} discovered</span>
              <button ref={closeButton} type="button" className="campfire-log-close" aria-label="Close Campfire Log" onClick={close}>
                <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.2" aria-hidden="true"><path d="m4 4 8 8m0-8-8 8" /></svg>
              </button>
            </header>
            <section ref={selection} tabIndex={-1} className="campfire-log-selection" aria-live="polite" aria-atomic="true">
              {selectedUnlocked ? <>
                <p className="campfire-log-caption">SELECTED DISCOVERY</p>
                <div className="campfire-log-selected-name">
                  <AchievementIcon icon={selectedUnlocked.icon} size={18} />
                  <h3>{selectedUnlocked.name}</h3>
                </div>
                <p className="campfire-log-description">{selectedUnlocked.description}</p>
              </> : selectedLocked ? <>
                <p className="campfire-log-caption">HINT</p>
                <p className="campfire-log-hint">{selectedLocked.hint}</p>
              </> : <p className="campfire-log-empty">No discoveries yet. Light the northern campfire, or choose a hidden discovery for a hint.</p>}
            </section>
            <ul className="campfire-discoveries" aria-label="Discoveries">
              {ACHIEVEMENTS.map((achievement, index) => (
                <li key={achievement.id}>
                  {record.unlocked[achievement.id] ? (
                    <button type="button" className="campfire-discovery" aria-pressed={effectiveSelectedId === achievement.id}
                      onClick={() => selectDiscovery(achievement.id)}>
                      <AchievementIcon icon={achievement.icon} />
                      {achievement.type === 'quantity' && <span className="campfire-discovery-count">{achievement.milestone}</span>}
                      <span className="campfire-discovery-name">{achievement.name}</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="campfire-discovery-locked"
                      aria-pressed={effectiveSelectedId === achievement.id}
                      aria-label={`Hidden discovery ${index + 1}. Show hint`}
                      onClick={() => selectDiscovery(achievement.id)}
                    >
                      ???
                    </button>
                  )}
                </li>
              ))}
            </ul>
            {unlockedCount === ACHIEVEMENTS.length && (
              <footer className="campfire-log-footer">
                <p className="campfire-log-complete-note">
                  All 15 found. I owe you a real marshmallow.
                </p>
                {onWatchMeteorShower && (
                  <button
                    type="button"
                    className="campfire-log-shower-action"
                    onClick={() => {
                      if (showerActive) {
                        onStopMeteorShower?.();
                      } else {
                        setOpen(false);
                        onWatchMeteorShower();
                      }
                    }}
                  >
                    <span className="campfire-log-shower-primary">
                      <Sparkles size={14} strokeWidth={1.6} aria-hidden="true" />
                      <span>{showerActive ? 'Stop meteor shower' : 'Watch a meteor shower'}</span>
                    </span>
                    {!showerActive && showerPreviewLabel && (
                      <span className="campfire-log-shower-meta">{showerPreviewLabel}</span>
                    )}
                  </button>
                )}
              </footer>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
