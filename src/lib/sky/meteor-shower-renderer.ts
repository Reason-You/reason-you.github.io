import { BACKGROUND_METEOR, meteorPhotometry } from './meteor-appearance';
import {
  projectSkyDirection,
  projectSkyDirectionSegment,
  type Camera,
  type SkyDirectionVector,
} from './projection';
import type { SkyView } from './look-up';
import { coRotateDirection, type ScheduledShowerMeteor } from './meteor-shower';
import type { ConstellationSegment } from './constellations';

export { coRotateDirection };

export interface RadiantMarker {
  direction: SkyDirectionVector;
  label: string;
  alpha: number;
}

export interface HostConstellationOverlay {
  segments: readonly ConstellationSegment[];
  name: string;
  alpha: number;
}

export interface MeteorShowerRenderOptions {
  camera: Camera;
  isDark: boolean;
  meteors: readonly ScheduledShowerMeteor[];
  elapsedSec: number;
  radiant: RadiantMarker | null;
  /** Observer latitude & playback speed enable exact equatorial composite registration. */
  latitudeDeg?: number;
  playbackSpeed?: number;
  /** Clamped sky-clock elapsed seconds (freezes celestial rotation once exposure settles). */
  skyElapsedSec?: number;
  /** Optional composite retention: completed meteors leave delicate stacked radiant traces. */
  stackComposite?: boolean;
  /** Optional host constellation wireframe illuminated softly around the radiant. */
  hostConstellation?: HostConstellationOverlay | null;
  /** Optional callback receiving the id of every meteor actually drawn in frame. */
  onMeteorDrawn?: (id: number) => void;
  reducedStatic?: boolean;
}

function slerpDirection(a: SkyDirectionVector, b: SkyDirectionVector, t: number): SkyDirectionVector {
  const x = a[0] + (b[0] - a[0]) * t;
  const y = a[1] + (b[1] - a[1]) * t;
  const z = a[2] + (b[2] - a[2]) * t;
  const len = Math.hypot(x, y, z) || 1;
  return [x / len, y / len, z / len];
}

/** Shortest-arc azimuth + altitude interpolation for smooth camera panning. */
export function interpolateSkyView(from: SkyView, to: SkyView, t: number): SkyView {
  const clamped = Math.max(0, Math.min(1, t));
  const deltaAz = ((((to.azimuth - from.azimuth) % 360) + 540) % 360) - 180;
  return {
    azimuth: (((from.azimuth + deltaAz * clamped) % 360) + 360) % 360,
    altitude: from.altitude + (to.altitude - from.altitude) * clamped,
  };
}

interface SpectralColors {
  /** Ignition / outer ionized emerald or cool edge tint. */
  ignitionRgb: string;
  /** Hot core color. */
  coreRgb: string;
  /** Trailing wake / plume color. */
  plumeRgb: string;
  /** Subtle stacked composite trace color. */
  stackRgb: string;
}

function spectralPalette(meteor: ScheduledShowerMeteor, isDark: boolean): SpectralColors {
  if (!isDark) {
    if (meteor.spectrum === 'oxygen') {
      return {
        ignitionRgb: '14, 88, 78',
        coreRgb: '26, 48, 72',
        plumeRgb: '104, 74, 40',
        stackRgb: '16, 84, 76',
      };
    }
    if (meteor.spectrum === 'magnesium') {
      return {
        ignitionRgb: '32, 60, 102',
        coreRgb: '24, 44, 72',
        plumeRgb: '108, 76, 42',
        stackRgb: '30, 54, 92',
      };
    }
    return {
      ignitionRgb: '112, 72, 24',
      coreRgb: '40, 52, 70',
      plumeRgb: '116, 76, 30',
      stackRgb: '104, 68, 22',
    };
  }

  if (meteor.spectrum === 'oxygen') {
    // Fast showers (PER, ORI, ETA, LEO): real [O I] 557.7 nm emerald-cyan leading glow -> white-hot -> warm amber wake.
    return {
      ignitionRgb: '126, 236, 206',
      coreRgb: meteor.bolide ? '236, 255, 248' : '226, 248, 244',
      plumeRgb: meteor.bolide ? '248, 202, 132' : '224, 192, 146',
      stackRgb: '164, 224, 214',
    };
  }
  if (meteor.spectrum === 'magnesium') {
    // Blue-white Mg I + crisp silver-gold.
    return {
      ignitionRgb: '176, 218, 255',
      coreRgb: meteor.bolide ? '248, 252, 255' : '232, 242, 255',
      plumeRgb: '239, 190, 126',
      stackRgb: '198, 216, 240',
    };
  }
  // Sodium-gold (GEM, SDA, URS): rich Na I 589 nm amber-gold.
  return {
    ignitionRgb: '255, 224, 162',
    coreRgb: meteor.bolide ? '255, 246, 220' : '255, 238, 204',
    plumeRgb: '242, 178, 102',
    stackRgb: '236, 204, 152',
  };
}

function drawHostConstellation(
  ctx: CanvasRenderingContext2D,
  overlay: HostConstellationOverlay,
  isDark: boolean,
): void {
  if (overlay.alpha <= 0.01 || overlay.segments.length === 0) return;
  const lineRgb = isDark ? '186, 210, 242' : '34, 54, 82';
  ctx.save();
  ctx.strokeStyle = `rgba(${lineRgb}, ${(overlay.alpha * (isDark ? 0.28 : 0.55)).toFixed(3)})`;
  ctx.lineWidth = isDark ? 0.9 : 1.1;
  ctx.lineCap = 'round';
  ctx.beginPath();
  for (let i = 0; i < overlay.segments.length; i += 1) {
    const seg = overlay.segments[i];
    ctx.moveTo(seg.from.x, seg.from.y);
    ctx.lineTo(seg.to.x, seg.to.y);
  }
  ctx.stroke();
  ctx.restore();
}

/** Draw a delicate hair-thin stacked composite trace of a completed meteor (long-exposure astrophotography). */
function drawCompositeTrace(
  ctx: CanvasRenderingContext2D,
  meteor: ScheduledShowerMeteor,
  startDir: SkyDirectionVector,
  endDir: SkyDirectionVector,
  camera: Camera,
  isDark: boolean,
  ageSec: number,
): boolean {
  const seg = projectSkyDirectionSegment(startDir, endDir, camera);
  if (!seg) return false;
  const { from, to } = seg;
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  if (dx * dx + dy * dy < 1.5) return false;

  const palette = spectralPalette(meteor, isDark);
  // Subtle fade-in as the live meteor finishes, holding at clear archival contrast.
  const settle = Math.min(1, Math.max(0, ageSec / 0.35));
  const baseAlpha = meteor.bolide
    ? (isDark ? 0.38 : 0.84)
    : meteor.fireball
      ? (isDark ? 0.26 : 0.72)
      : meteor.kind === 'sporadic'
        ? (isDark ? 0.18 : 0.58)
        : (isDark ? 0.19 : 0.64);
  const alpha = baseAlpha * settle;

  const grad = ctx.createLinearGradient(from.x, from.y, to.x, to.y);
  grad.addColorStop(0, `rgba(${palette.stackRgb}, 0)`);
  grad.addColorStop(0.22, `rgba(${palette.ignitionRgb}, ${(alpha * 0.82).toFixed(3)})`);
  grad.addColorStop(0.75, `rgba(${palette.stackRgb}, ${alpha.toFixed(3)})`);
  grad.addColorStop(1, `rgba(${palette.plumeRgb}, 0)`);

  ctx.strokeStyle = grad;
  ctx.lineWidth = meteor.bolide ? (isDark ? 1.4 : 1.8) : meteor.fireball ? (isDark ? 1.0 : 1.4) : (isDark ? 0.8 : 1.15);
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(from.x, from.y);
  ctx.lineTo(to.x, to.y);
  ctx.stroke();
  return true;
}

/** Draw a wispy, upper-atmosphere wind-sheared persistent ionized train strictly behind the meteor head. */
function drawPersistentTrain(
  ctx: CanvasRenderingContext2D,
  meteor: ScheduledShowerMeteor,
  startDir: SkyDirectionVector,
  endDir: SkyDirectionVector,
  trainElapsedSec: number,
  trainDurationSec: number,
  maxTrailT: number,
  camera: Camera,
  isDark: boolean,
): void {
  if (trainElapsedSec < 0 || trainElapsedSec >= trainDurationSec) return;
  const startT = 0.22;
  const endT = Math.min(0.76, maxTrailT);
  if (endT <= startT + 0.02) return;
  const p = trainElapsedSec / trainDurationSec;
  const fade = Math.pow(1 - p, 1.45);
  if (fade <= 0.01) return;

  const segStart = slerpDirection(startDir, endDir, startT);
  const segEnd = slerpDirection(startDir, endDir, endT);
  const projected = projectSkyDirectionSegment(segStart, segEnd, camera);
  if (!projected) return;
  const { from, to } = projected;
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const len = Math.hypot(dx, dy);
  if (len < 6) return;

  // Gentle sinusoidal high-altitude wind shear perpendicular to the meteor path.
  const nx = -dy / len;
  const ny = dx / len;
  const driftPx = (meteor.bolide ? 14 : 7) * Math.pow(p, 0.78);
  const palette = spectralPalette(meteor, isDark);
  const trainRgb = meteor.spectrum === 'oxygen' ? palette.ignitionRgb : palette.plumeRgb;

  ctx.save();
  const points: Array<{ x: number; y: number }> = [];
  const steps = 8;
  for (let i = 0; i <= steps; i += 1) {
    const t = i / steps;
    const envelope = Math.sin(t * Math.PI);
    const wave = Math.sin(t * Math.PI * 2.2 + p * 2.0) * 0.55 + 0.45;
    const offset = driftPx * envelope * wave;
    points.push({
      x: from.x + dx * t + nx * offset,
      y: from.y + dy * t + ny * offset,
    });
  }

  const drawRibbon = (width: number, alpha: number) => {
    const grad = ctx.createLinearGradient(from.x, from.y, to.x, to.y);
    grad.addColorStop(0, `rgba(${trainRgb}, 0)`);
    grad.addColorStop(0.3, `rgba(${trainRgb}, ${alpha.toFixed(3)})`);
    grad.addColorStop(0.7, `rgba(${palette.coreRgb}, ${(alpha * 0.85).toFixed(3)})`);
    grad.addColorStop(1, `rgba(${trainRgb}, 0)`);
    ctx.strokeStyle = grad;
    ctx.lineWidth = width;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(points[0].x, points[0].y);
    for (let i = 1; i < points.length - 1; i += 1) {
      const mx = (points[i].x + points[i + 1].x) * 0.5;
      const my = (points[i].y + points[i + 1].y) * 0.5;
      ctx.quadraticCurveTo(points[i].x, points[i].y, mx, my);
    }
    const last = points[points.length - 1];
    ctx.lineTo(last.x, last.y);
    ctx.stroke();
  };

  const baseAlpha = (meteor.bolide ? (isDark ? 0.28 : 0.24) : (isDark ? 0.14 : 0.15)) * fade;
  drawRibbon((meteor.bolide ? 10 : 5) * (1 + p * 1.4), baseAlpha * 0.35);
  drawRibbon((meteor.bolide ? 3.2 : 1.8) * (1 + p * 0.7), baseAlpha);
  ctx.restore();
}

function drawMeteorStreak(
  ctx: CanvasRenderingContext2D,
  meteor: ScheduledShowerMeteor,
  startDir: SkyDirectionVector,
  endDir: SkyDirectionVector,
  tailT: number,
  headT: number,
  envelope: number,
  u: number,
  camera: Camera,
  isDark: boolean,
  reducedStatic: boolean,
): boolean {
  if (envelope <= 0.005 || headT <= tailT) return false;
  const tailDir = slerpDirection(startDir, endDir, tailT);
  const headDir = slerpDirection(startDir, endDir, headT);
  const segment = projectSkyDirectionSegment(tailDir, headDir, camera);
  if (!segment) return false;

  const { from, to } = segment;
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  if (dx * dx + dy * dy < 0.75) return false;

  const light = meteorPhotometry(meteor.gain, meteor.fireball, isDark);
  const palette = spectralPalette(meteor, isDark);
  const midRatio = BACKGROUND_METEOR.midAlpha / BACKGROUND_METEOR.tipAlpha;

  // Climax bolide mid-flight flare (peak brightness around u = 0.42..0.68).
  const flare = meteor.bolide && !reducedStatic
    ? 1 + 0.65 * Math.exp(-Math.pow((u - 0.54) / 0.14, 2))
    : 1;

  // Whisper-soft atmospheric scatter flash when the climax bolide flares (disabled in reducedStatic).
  const projectedHead = headDir[2] >= 0 ? projectSkyDirection(headDir, camera) : null;
  if (meteor.bolide && !reducedStatic && projectedHead && u > 0.36 && u < 0.72) {
    const flashEnv = Math.exp(-Math.pow((u - 0.53) / 0.095, 2));
    if (flashEnv > 0.04) {
      const flashAlpha = (isDark ? 0.085 : 0.06) * flashEnv;
      const flashRadius = Math.max(camera.width, camera.height) * 0.52;
      const radGrad = ctx.createRadialGradient(
        projectedHead.x, projectedHead.y, 0,
        projectedHead.x, projectedHead.y, flashRadius,
      );
      radGrad.addColorStop(0, `rgba(${palette.ignitionRgb}, ${(flashAlpha * 1.4).toFixed(3)})`);
      radGrad.addColorStop(0.35, `rgba(${palette.plumeRgb}, ${(flashAlpha * 0.65).toFixed(3)})`);
      radGrad.addColorStop(1, `rgba(${palette.plumeRgb}, 0)`);
      ctx.fillStyle = radGrad;
      ctx.fillRect(0, 0, camera.width, camera.height);
    }
  }

  const strokeSpectral = (width: number, alpha: number, outerPlume: boolean) => {
    const clampedAlpha = Math.min(0.98, alpha * envelope * flare);
    if (clampedAlpha <= 0.005) return;
    const grad = ctx.createLinearGradient(from.x, from.y, to.x, to.y);
    if (outerPlume) {
      grad.addColorStop(0, `rgba(${palette.plumeRgb}, 0)`);
      grad.addColorStop(0.45, `rgba(${palette.plumeRgb}, ${(clampedAlpha * midRatio).toFixed(3)})`);
      grad.addColorStop(0.84, `rgba(${palette.ignitionRgb}, ${(clampedAlpha * 0.85).toFixed(3)})`);
      grad.addColorStop(1, `rgba(${palette.coreRgb}, ${clampedAlpha.toFixed(3)})`);
    } else {
      grad.addColorStop(0, `rgba(${palette.plumeRgb}, 0)`);
      grad.addColorStop(0.32, `rgba(${palette.ignitionRgb}, ${(clampedAlpha * midRatio).toFixed(3)})`);
      grad.addColorStop(0.76, `rgba(${palette.coreRgb}, ${(clampedAlpha * 0.92).toFixed(3)})`);
      grad.addColorStop(1, `rgba(${palette.coreRgb}, ${clampedAlpha.toFixed(3)})`);
    }
    ctx.strokeStyle = grad;
    ctx.lineWidth = width;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(from.x, from.y);
    ctx.lineTo(to.x, to.y);
    ctx.stroke();
  };

  strokeSpectral(light.plumeWidth * (meteor.bolide ? 1.4 : 1.15), light.plumeAlpha * 1.65, true);
  strokeSpectral(light.coreWidth * (meteor.bolide ? 1.3 : 1.15), Math.min(0.98, light.coreAlpha * 2.15), false);

  if (
    projectedHead &&
    projectedHead.x >= -16 &&
    projectedHead.x <= camera.width + 16 &&
    projectedHead.y >= -16 &&
    projectedHead.y <= camera.height + 16
  ) {
    const headAlpha = Math.min(0.98, light.headAlpha * 1.6 * envelope * flare);
    const radius = meteor.bolide ? 3.5 * flare : meteor.fireball ? 2.6 : 1.45;
    if (meteor.fireball || meteor.bolide) {
      const haloR = meteor.bolide ? 16 * flare : 8;
      const haloGrad = ctx.createRadialGradient(
        projectedHead.x, projectedHead.y, 0,
        projectedHead.x, projectedHead.y, haloR,
      );
      haloGrad.addColorStop(0, `rgba(${palette.ignitionRgb}, ${(headAlpha * (meteor.bolide ? 0.42 : 0.22)).toFixed(3)})`);
      haloGrad.addColorStop(1, `rgba(${palette.plumeRgb}, 0)`);
      ctx.fillStyle = haloGrad;
      ctx.beginPath();
      ctx.arc(projectedHead.x, projectedHead.y, haloR, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = `rgba(${palette.coreRgb}, ${headAlpha.toFixed(3)})`;
    ctx.beginPath();
    ctx.arc(projectedHead.x, projectedHead.y, radius, 0, Math.PI * 2);
    ctx.fill();

    if (meteor.fireball || meteor.bolide) {
      const spike = meteor.bolide ? 11 * flare : 6.2;
      ctx.strokeStyle = `rgba(${palette.coreRgb}, ${(headAlpha * 0.68).toFixed(3)})`;
      ctx.lineWidth = meteor.bolide ? 0.95 : 0.78;
      ctx.beginPath();
      ctx.moveTo(projectedHead.x - spike, projectedHead.y);
      ctx.lineTo(projectedHead.x + spike, projectedHead.y);
      ctx.moveTo(projectedHead.x, projectedHead.y - spike);
      ctx.lineTo(projectedHead.x, projectedHead.y + spike);
      ctx.stroke();
    }
  }

  // Terminal fragmentation embers for climax bolides.
  if (meteor.bolide && meteor.fragments && !reducedStatic && projectedHead && u > 0.6) {
    const segLen = Math.hypot(dx, dy) || 1;
    const ux = dx / segLen;
    const uy = dy / segLen;
    const nx = -uy;
    const ny = ux;
    for (let i = 0; i < meteor.fragments.length; i += 1) {
      const frag = meteor.fragments[i];
      if (u < frag.startU) continue;
      const fu = Math.min(1, (u - frag.startU) / (1 - frag.startU));
      const fAlpha = Math.max(0, (1 - fu) * 0.85 * envelope);
      if (fAlpha <= 0.02) continue;
      const lagPx = segLen * frag.lagFraction * (0.6 + fu * 1.4);
      const latPx = frag.lateralRad * camera.scale * fu * 0.65;
      const fx = projectedHead.x - ux * lagPx + nx * latPx;
      const fy = projectedHead.y - uy * lagPx + ny * latPx;
      ctx.fillStyle = `rgba(${palette.plumeRgb}, ${fAlpha.toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(fx, fy, 1.35 * (1 - fu * 0.5), 0, Math.PI * 2);
      ctx.fill();
    }
  }
  return true;
}

/**
 * Position a radiant label inside viewport margins without overlapping the ±10px reticle.
 * Prefers horizontal right/left placement and falls back to centered vertical placement on narrow viewports.
 */
export function computeRadiantLabelPosition(
  pt: { x: number; y: number },
  labelWidth: number,
  viewportWidth: number,
  viewportHeight: number,
): { x: number; y: number } {
  const padX = 14;
  const offset = 15;
  const minBaselineY = 22;
  const maxBaselineY = Math.max(minBaselineY, viewportHeight - 20);
  const clampedMidY = Math.max(minBaselineY, Math.min(maxBaselineY, pt.y + 4));

  if (pt.x + offset + labelWidth <= viewportWidth - padX) {
    return { x: pt.x + offset, y: clampedMidY };
  }
  if (pt.x - offset - labelWidth >= padX) {
    return { x: pt.x - offset - labelWidth, y: clampedMidY };
  }
  const x = Math.max(padX, Math.min(viewportWidth - padX - labelWidth, pt.x - labelWidth / 2));
  const aboveY = pt.y - 17;
  const y = aboveY >= minBaselineY ? aboveY : Math.min(maxBaselineY, pt.y + 24);
  return { x, y };
}

function drawRadiantMarker(
  ctx: CanvasRenderingContext2D,
  radiant: RadiantMarker,
  camera: Camera,
  isDark: boolean,
): void {
  if (radiant.alpha <= 0.01) return;
  const pt = projectSkyDirection(radiant.direction, camera);
  if (!pt || pt.x < 12 || pt.x > camera.width - 12 || pt.y < 12 || pt.y > camera.height - 12) return;

  const strokeRgb = isDark ? '228, 185, 118' : '140, 102, 56';
  const textRgb = isDark ? '226, 232, 240' : '51, 65, 85';
  const strokeOpacity = isDark ? 0.56 : 0.78;
  const textOpacity = isDark ? 0.68 : 0.82;

  ctx.save();
  ctx.strokeStyle = `rgba(${strokeRgb}, ${(strokeOpacity * radiant.alpha).toFixed(3)})`;
  ctx.lineWidth = 1;

  // Classic understated star-atlas radiant reticle: four short ticks around an open center.
  const inner = 5;
  const outer = 10;
  ctx.beginPath();
  ctx.moveTo(pt.x - outer, pt.y);
  ctx.lineTo(pt.x - inner, pt.y);
  ctx.moveTo(pt.x + inner, pt.y);
  ctx.lineTo(pt.x + outer, pt.y);
  ctx.moveTo(pt.x, pt.y - outer);
  ctx.lineTo(pt.x, pt.y - inner);
  ctx.moveTo(pt.x, pt.y + inner);
  ctx.lineTo(pt.x, pt.y + outer);
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(pt.x, pt.y, 1.5, 0, Math.PI * 2);
  ctx.fillStyle = `rgba(${strokeRgb}, ${(strokeOpacity * 0.9 * radiant.alpha).toFixed(3)})`;
  ctx.fill();

  // Keep label inside viewport bounds with quiet star-chart typography, never colliding with the reticle.
  ctx.font = '400 11px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  ctx.fillStyle = `rgba(${textRgb}, ${(textOpacity * radiant.alpha).toFixed(3)})`;
  const metrics = ctx.measureText(radiant.label);
  const labelPos = computeRadiantLabelPosition(pt, metrics.width, camera.width, camera.height);
  ctx.fillText(radiant.label, labelPos.x, labelPos.y);
  ctx.restore();
}

/** Draw host constellation, stacked composite traces, persistent trains, live spectral meteors, and radiant reticle. */
export function drawMeteorShowerFrame(
  ctx: CanvasRenderingContext2D,
  options: MeteorShowerRenderOptions,
): void {
  const {
    camera,
    isDark,
    meteors,
    elapsedSec,
    radiant,
    latitudeDeg,
    playbackSpeed = 0,
    skyElapsedSec = elapsedSec,
    stackComposite = false,
    hostConstellation = null,
    onMeteorDrawn,
    reducedStatic = false,
  } = options;
  ctx.clearRect(0, 0, camera.width, camera.height);

  if (hostConstellation) {
    drawHostConstellation(ctx, hostConstellation, isDark);
  }

  if (radiant) {
    drawRadiantMarker(ctx, radiant, camera, isDark);
  }

  if (reducedStatic) {
    const showerMeteors = meteors.filter(m => m.kind === 'shower').slice(0, 12);
    for (let i = 0; i < showerMeteors.length; i += 1) {
      const meteor = showerMeteors[i];
      const traceOk = drawCompositeTrace(ctx, meteor, meteor.startDir, meteor.endDir, camera, isDark, 1);
      const streakOk = drawMeteorStreak(ctx, meteor, meteor.startDir, meteor.endDir, 0.14, 0.88, 0.78, 0.65, camera, isDark, true);
      if (traceOk || streakOk) onMeteorDrawn?.(meteor.id);
    }
    return;
  }

  const canCoRotate = latitudeDeg !== undefined && playbackSpeed > 0;
  const meteorDirs = (meteor: ScheduledShowerMeteor): { start: SkyDirectionVector; end: SkyDirectionVector } => {
    if (!canCoRotate) return { start: meteor.startDir, end: meteor.endDir };
    const deltaVirtualMs = Math.max(0, skyElapsedSec - meteor.spawnSec) * playbackSpeed * 1000;
    return {
      start: coRotateDirection(meteor.startDir, latitudeDeg, deltaVirtualMs),
      end: coRotateDirection(meteor.endDir, latitudeDeg, deltaVirtualMs),
    };
  };

  // Pass 1: Equatorially registered composite stacked traces, strictly clamped behind the live head during flight.
  if (stackComposite) {
    for (let i = 0; i < meteors.length; i += 1) {
      const meteor = meteors[i];
      const finishedAge = elapsedSec - (meteor.spawnSec + meteor.durationSec * 0.72);
      if (finishedAge <= 0) continue;
      const { start, end } = meteorDirs(meteor);
      const local = elapsedSec - meteor.spawnSec;
      const traceEnd = local >= meteor.durationSec
        ? end
        : slerpDirection(start, end, 1 - Math.pow(1 - Math.max(0, local / meteor.durationSec), 1.45));
      if (drawCompositeTrace(ctx, meteor, start, traceEnd, camera, isDark, finishedAge)) {
        onMeteorDrawn?.(meteor.id);
      }
    }
  }

  // Pass 2: Drifting ionized persistent trains strictly behind the moving meteor head.
  for (let i = 0; i < meteors.length; i += 1) {
    const meteor = meteors[i];
    if (!meteor.trainDurationSec) continue;
    const trainStart = meteor.spawnSec + meteor.durationSec * 0.45;
    const trainElapsed = elapsedSec - trainStart;
    if (trainElapsed < 0 || trainElapsed >= meteor.trainDurationSec) continue;
    const local = elapsedSec - meteor.spawnSec;
    const headT = local >= meteor.durationSec ? 1 : 1 - Math.pow(1 - Math.max(0, local / meteor.durationSec), 1.45);
    const { start, end } = meteorDirs(meteor);
    drawPersistentTrain(ctx, meteor, start, end, trainElapsed, meteor.trainDurationSec, headT, camera, isDark);
  }

  // Pass 3: Live spectral meteors & climax bolide.
  for (let i = 0; i < meteors.length; i += 1) {
    const meteor = meteors[i];
    const local = elapsedSec - meteor.spawnSec;
    if (local < 0 || local > meteor.durationSec) continue;
    const u = local / meteor.durationSec;
    const headT = 1 - Math.pow(1 - u, 1.45);
    const tailSpan = meteor.bolide ? 0.78 : meteor.fireball ? 0.72 : 0.58;
    const tailT = Math.max(0, headT - tailSpan * Math.min(1, u * 2.4));
    const fadeIn = Math.min(1, u / 0.1);
    const fadeOut = u > 0.7 ? Math.max(0, (1 - u) / 0.3) : 1;
    const { start, end } = meteorDirs(meteor);
    if (drawMeteorStreak(ctx, meteor, start, end, tailT, headT, fadeIn * fadeOut, u, camera, isDark, false)) {
      onMeteorDrawn?.(meteor.id);
    }
  }
}
