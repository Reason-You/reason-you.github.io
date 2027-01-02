import { create } from 'zustand';
import { evaluateAchievements, type AchievementEvent } from '../achievements/evaluate';
import { emptyAchievementRecord, loadAchievementRecord, saveAchievementRecord, type AchievementRecord } from '../achievements/persistence';
import { isSkyAchievement, type AchievementId } from '../achievements/definitions';

export type AchievementNotice = { key: string } & (
  | { type: 'achievement'; id: AchievementId }
  | { type: 'burnt' }
);

/** At marshmallow 40, campfire notices stay quiet while independent sky discoveries still display. */
export function selectActiveAchievementNotice(
  notices: readonly AchievementNotice[],
  eaten: number,
): { notice: AchievementNotice | undefined; quiet: boolean } {
  if (eaten !== 40) return { notice: notices[0], quiet: false };
  const skyNotice = notices.find(n => n.type === 'achievement' && isSkyAchievement(n.id));
  return { notice: skyNotice, quiet: !skyNotice };
}

interface AchievementState {
  record: AchievementRecord;
  hydrated: boolean;
  notices: AchievementNotice[];
  hydrate: () => void;
  discover: (event: AchievementEvent) => AchievementId[];
  enqueueNotices: (notices: AchievementNotice[], prepend?: boolean) => void;
  dismissNotice: (key: string) => void;
  clearNonAchievementNotices: () => void;
  clearNotices: () => void;
}

/** Permanent discoveries and shared toast queue. Current campfire state stays in Campfire. */
export const useAchievementStore = create<AchievementState>((set, get) => ({
  record: emptyAchievementRecord(),
  hydrated: false,
  notices: [],
  hydrate: () => {
    if (!get().hydrated) set({ record: loadAchievementRecord(), hydrated: true });
  },
  discover: (event) => {
    get().hydrate();
    const previous = get().record;
    const ids = evaluateAchievements(event, Object.keys(previous.unlocked) as AchievementId[]);
    if (!ids.length) return [];
    const time = new Date().toISOString();
    const unlocked = { ...previous.unlocked };
    ids.forEach(id => { unlocked[id] = time; });
    const recentId = ids.includes('make-a-wish-at-the-marshmallowids') ? 'make-a-wish-at-the-marshmallowids' : ids[ids.length - 1];
    const record: AchievementRecord = { version: 1, unlocked, recentId };
    set({ record });
    saveAchievementRecord(record);
    return ids;
  },
  enqueueNotices: (incoming, prepend = false) => {
    if (!incoming.length) return;
    set((state) => {
      const existing = new Set(state.notices.map(n => n.key));
      const unique = incoming.filter(n => !existing.has(n.key));
      if (!unique.length) return state;
      return { notices: prepend ? [...unique, ...state.notices] : [...state.notices, ...unique] };
    });
  },
  dismissNotice: (key) => set((state) => ({
    notices: state.notices.filter(notice => notice.key !== key),
  })),
  clearNonAchievementNotices: () => set((state) => ({
    notices: state.notices.filter(notice => notice.type === 'achievement'),
  })),
  clearNotices: () => set({ notices: [] }),
}));
