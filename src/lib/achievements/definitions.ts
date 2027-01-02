import type { SkyFacing } from '../sky/look-up';

export interface AchievementDefinition {
  id: string;
  name: string;
  icon: string;
  type: 'quantity' | 'directions' | 'starlight' | 'fireball' | 'polaris' | 'dawn' | 'constellations';
  condition: string;
  description: string;
  hint: string;
  order: number;
  milestone?: number;
}

export const ACHIEVEMENTS = [
  {
    id: 'a-taste-of-the-stars',
    name: 'A Taste of the Stars',
    icon: 'sparkles',
    type: 'starlight',
    condition: 'Eat a starlit marshmallow.',
    description: 'A little night sky, tasted.',
    hint: 'Keep roasting. Some marshmallows catch a spark of starlight.',
    order: 10,
  },
  {
    id: 'make-a-wish-at-the-marshmallowids',
    name: 'Make a Wish at the Marshmallowids',
    icon: 'comet',
    type: 'fireball',
    condition: 'Eat a rare starlit marshmallow and release its fireball.',
    description: 'A rare starlit marshmallow released a fireball.',
    hint: 'A rarer starlit marshmallow burns brighter than the rest.',
    order: 5,
  },
  {
    id: 'four-skies-one-campfire',
    name: 'Four Skies, One Campfire',
    icon: 'compass',
    type: 'directions',
    condition: 'Look north, east, south and west while the same campfire burns.',
    description: 'Four directions, one campfire.',
    hint: 'Look north, east, south, and west while the same fire still burns.',
    order: 20,
  },
  {
    id: 'the-star-that-stayed',
    name: 'The Star That Stayed',
    icon: 'star',
    type: 'polaris',
    condition: 'Pin Polaris in the northern sky, or watch star trails turn around the southern celestial pole.',
    description: 'Where the sky stands still.',
    hint: 'Watch star trails to find where the sky holds still. Select Polaris in the north, or turn south below the equator.',
    order: 30,
  },
  {
    id: 'until-the-stars-fade',
    name: 'Until the Stars Fade',
    icon: 'sunrise',
    type: 'dawn',
    condition: 'Use Star trails to carry night into dawn.',
    description: 'Followed the turning sky.',
    hint: 'Use Star trails to carry night into dawn.',
    order: 40,
  },
  {
    id: 'drawing-in-starlight',
    name: 'Drawing in Starlight',
    icon: 'telescope',
    type: 'constellations',
    condition: 'Pin bright stars from three different constellations at once.',
    description: 'Three constellations lit at once.',
    hint: 'Select bright stars across the sky to light up three constellations at once.',
    order: 50,
  },
  {
    id: 'cosmic-roaster',
    name: 'Cosmic Roaster',
    icon: 'flame',
    type: 'quantity',
    milestone: 10,
    condition: 'Eat 10 marshmallows during one visit to Stars Above.',
    description: '10 marshmallows',
    hint: 'Roast a handful of marshmallows in one visit.',
    order: 110,
  },
  {
    id: 'still-hungry',
    name: 'Still Hungry?',
    icon: 'utensils',
    type: 'quantity',
    milestone: 20,
    condition: 'Eat 20 marshmallows during one visit to Stars Above.',
    description: '20 marshmallows',
    hint: 'Roast and eat a few more marshmallows in one visit.',
    order: 120,
  },
  {
    id: 'phd-in-marshmallows',
    name: 'Ph.D. in Marshmallows',
    icon: 'graduation',
    type: 'quantity',
    milestone: 30,
    condition: 'Eat 30 marshmallows during one visit to Stars Above.',
    description: '30 marshmallows',
    hint: 'Roast and eat a few more marshmallows in one visit.',
    order: 130,
  },
  {
    id: 'the-answer-was-marshmallows',
    name: 'The Answer Was Marshmallows',
    icon: 'orbit',
    type: 'quantity',
    milestone: 42,
    condition: 'Eat 42 marshmallows during one visit to Stars Above.',
    description: '42 marshmallows',
    hint: 'Keep roasting and eating marshmallows in the same visit.',
    order: 142,
  },
  {
    id: '64-bit-sugar-rush',
    name: '64-bit Sugar Rush',
    icon: 'binary',
    type: 'quantity',
    milestone: 64,
    condition: 'Eat 64 marshmallows during one visit to Stars Above.',
    description: '64 marshmallows',
    hint: 'Keep roasting and eating marshmallows in the same visit.',
    order: 164,
  },
  {
    id: 'three-quarters-still-here',
    name: 'Three Quarters. Still Here?',
    icon: 'pie',
    type: 'quantity',
    milestone: 75,
    condition: 'Eat 75 marshmallows during one visit to Stars Above.',
    description: '75 marshmallows',
    hint: 'Keep roasting and eating marshmallows in the same visit.',
    order: 175,
  },
  {
    id: '88-constellations-one-campfire',
    name: '88 Constellations, One Campfire',
    icon: 'waypoints',
    type: 'quantity',
    milestone: 88,
    condition: 'Eat 88 marshmallows during one visit to Stars Above.',
    description: '88 marshmallows',
    hint: 'See how many marshmallows you can roast and eat in one visit.',
    order: 188,
  },
  {
    id: 'just-one-more',
    name: 'Just One More.',
    icon: 'plus',
    type: 'quantity',
    milestone: 99,
    condition: 'Eat 99 marshmallows during one visit to Stars Above.',
    description: '99 marshmallows',
    hint: 'See how many marshmallows you can roast and eat in one visit.',
    order: 199,
  },
  {
    id: 'at-the-end-of-the-universe',
    name: 'At the End of the Universe',
    icon: 'infinity',
    type: 'quantity',
    milestone: 100,
    condition: 'Eat 100 marshmallows during one visit to Stars Above.',
    description: '100 marshmallows',
    hint: 'See how many marshmallows you can roast and eat in one visit.',
    order: 200,
  },
] as const satisfies readonly AchievementDefinition[];

export type AchievementId = typeof ACHIEVEMENTS[number]['id'];
export const CAMPFIRE_DIRECTIONS: readonly SkyFacing[] = ['south', 'west', 'north', 'east'];
export const ACHIEVEMENT_STORAGE_KEY = 'stars-above-achievements-v1';

export const POLARIS_HIP = 11767;
export const POLARIS_HYG_ID = 11734;
export const CONSTELLATION_DISCOVERY_COUNT = 3;
export const DAWN_SUN_ALTITUDE_DEG = -6;
export const DAWN_FALLBACK_MS = 6 * 60 * 60 * 1000;

export function isAchievementId(value: unknown): value is AchievementId {
  return ACHIEVEMENTS.some(a => a.id === value);
}

export function isSkyAchievement(id: AchievementId): boolean {
  const achievement = ACHIEVEMENTS.find(a => a.id === id);
  return achievement !== undefined && (
    achievement.type === 'directions' ||
    achievement.type === 'polaris' ||
    achievement.type === 'dawn' ||
    achievement.type === 'constellations'
  );
}
