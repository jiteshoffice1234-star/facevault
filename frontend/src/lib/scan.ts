/**
 * Multi-frame scan pipeline.
 *
 * Collects quality-approved frames, aligns and normalizes their landmarks,
 * rejects outliers, and aggregates measurements into a stable, deterministic
 * result with an honest reliability estimate. Deterministic for identical
 * input frames and settings: median aggregation, stable sorts, no randomness.
 */
import { isValidMesh, type Mesh } from './landmarks'
import { alignRoll, normalizeMesh, type Pose } from './pose'
import { gradeFrame, DEFAULT_QUALITY_CONFIG } from './quality'
import type { EngineFrame, FrameQuality, QualityConfig } from './quality'

export interface ScanSettings {
  /** Consecutive acceptable frames required before capture completes. */
  requiredFrames: number
  /** Give up waiting and analyze the best frames collected so far. */
  maxWaitMs: number
  /** Quality configuration. */
  quality: QualityConfig
  /** Require stability between consecutive frames. */
  requireStability: boolean
}

export const DEFAULT_SCAN_SETTINGS: ScanSettings = {
  requiredFrames: 5,
  maxWaitMs: 15000,
  quality: DEFAULT_QUALITY_CONFIG,
  requireStability: true,
}

export interface ScanCandidate {
  frame: EngineFrame
  quality: FrameQuality
  mesh: Mesh
  capturedAt: number
}

export type ScanOutcome =
  | { ok: true; candidates: ScanCandidate[]; selected: Mesh; reliability: Reliability; usedFallback: boolean }
  | { ok: false; reason: 'no-face' | 'multiple-faces' | 'low-quality' | 'timeout'; lastQuality: FrameQuality | null }

export interface Reliability {
  /** 0..1 aggregate confidence in the scan geometry. */
  score: number
  band: 'low' | 'medium' | 'high'
  framesUsed: number
  framesCollected: number
  /** Mean quality overall of the frames that passed the gate. */
  meanQuality: number
  /** Coefficient of variation across frames for key measurements (undefined when <2 frames). */
  stabilityCv: number
  /** Human-readable factors that lowered confidence. */
  factors: string[]
}

const RELIABILITY_KEYS = [
  'faceWidth',
  'faceLength',
  'eyeWidth',
  'interPupil',
  'noseWidth',
  'mouthWidth',
  'jawWidth',
  'cheekWidth',
] as const

/**
 * Roll-align and similarity-normalize a mesh for cross-frame comparison.
 * Depth is rescaled with the same factor so z-ordering relationships hold.
 */
function canonicalize(mesh: Mesh): Mesh | null {
  if (!isValidMesh(mesh)) return null
  return normalizeMesh(alignRoll(mesh))
}

/** Mean absolute deviation of one mesh from a reference mesh. */
function meshDeviation(mesh: Mesh, reference: Mesh): number {
  let sum = 0
  for (let i = 0; i < mesh.length; i++) {
    sum += Math.hypot(mesh[i].x - reference[i].x, mesh[i].y - reference[i].y)
  }
  return sum / mesh.length
}

export function median(values: number[]): number {
  if (values.length === 0) return NaN
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

function coefficientOfVariation(values: number[]): number {
  if (values.length < 2) return 0
  const mean = values.reduce((a, b) => a + b, 0) / values.length
  if (mean === 0) return Infinity
  const variance = values.reduce((a, b) => a + (b - mean) ** 2, 0) / values.length
  return Math.sqrt(variance) / Math.abs(mean)
}

/**
 * Aggregate a set of quality-approved candidates into one stable mesh and a
 * reliability estimate.
 *
 * Steps: validate -> roll-align + normalize -> median reference mesh -> drop
 * outlier frames (>3 median absolute deviations) -> median per landmark.
 */
export function aggregateFrames(candidates: ScanCandidate[]): { mesh: Mesh; reliability: Reliability } | null {
  const canonical = candidates.map((c) => canonicalize(c.mesh))
  if (canonical.length === 0 || canonical.some((m) => m === null)) return null

  const meshes = canonical as Mesh[]
  const n = meshes[0].length

  // First pass: median reference mesh.
  const reference: Mesh = new Array(n)
  for (let i = 0; i < n; i++) {
    reference[i] = {
      x: median(meshes.map((m) => m[i].x)),
      y: median(meshes.map((m) => m[i].y)),
      z: median(meshes.map((m) => m[i].z)),
    }
  }

  // Outlier rejection per frame (MAD over per-frame deviation).
  const deviations = meshes.map((m) => meshDeviation(m, reference))
  const medDev = median(deviations)
  const mad = median(deviations.map((d) => Math.abs(d - medDev)))
  const threshold = medDev + 3 * Math.max(mad, 1e-6)
  const kept: number[] = []
  for (let f = 0; f < meshes.length; f++) {
    if (deviations[f] <= threshold) kept.push(f)
  }
  // Always keep at least the three least-deviating frames so a noisy batch
  // never shrinks to one frame silently.
  if (kept.length < Math.min(3, meshes.length)) {
    kept.length = 0
    meshes
      .map((_, i) => i)
      .sort((a, b) => deviations[a] - deviations[b])
      .slice(0, Math.min(3, meshes.length))
      .forEach((i) => kept.push(i))
  }

  // Final median over kept frames.
  const selected: Mesh = new Array(n)
  for (let i = 0; i < n; i++) {
    selected[i] = {
      x: median(kept.map((f) => meshes[f][i].x)),
      y: median(kept.map((f) => meshes[f][i].y)),
      z: median(kept.map((f) => meshes[f][i].z)),
    }
  }

  const meanQuality = median(kept.map((f) => candidates[f].quality.overall))
  const factors: string[] = []
  if (meanQuality < 0.85) factors.push('scan conditions were imperfect')
  if (kept.length < 3) factors.push('few clean frames')
  if (candidates.length > kept.length) factors.push('some frames rejected as outliers')

  // Cross-frame stability of key measurements, measured on aligned meshes.
  const cvs: number[] = []
  for (const key of RELIABILITY_KEYS) {
    const vals = kept.map((f) => measureKey(meshes[f], key))
    const cv = coefficientOfVariation(vals)
    if (Number.isFinite(cv)) cvs.push(cv)
  }
  const stabilityCv = cvs.length ? median(cvs) : 0
  if (stabilityCv > 0.04) factors.push('measurements shifted between frames')

  const framesPenalty = Math.min(0.25, Math.max(0, 3 - kept.length) * 0.08)
  const qualityPenalty = (1 - meanQuality) * 0.5
  const stabilityPenalty = Math.min(0.25, Math.max(0, stabilityCv - 0.02) * 6)
  const score = Math.max(0.05, Math.min(1, 1 - framesPenalty - qualityPenalty - stabilityPenalty))
  const band = score >= 0.8 ? 'high' : score >= 0.55 ? 'medium' : 'low'

  return {
    mesh: selected,
    reliability: {
      score,
      band,
      framesUsed: kept.length,
      framesCollected: candidates.length,
      meanQuality,
      stabilityCv,
      factors,
    },
  }
}

function measureKey(mesh: Mesh, key: (typeof RELIABILITY_KEYS)[number]): number {
  const d = (i: number, j: number) => Math.hypot(mesh[i].x - mesh[j].x, mesh[i].y - mesh[j].y)
  switch (key) {
    case 'faceWidth': return d(234, 454)
    case 'faceLength': return d(10, 152)
    case 'eyeWidth': return (d(33, 133) + d(263, 362)) / 2
    case 'interPupil': return d(468, 473)
    case 'noseWidth': return d(49, 279)
    case 'mouthWidth': return d(61, 291)
    case 'jawWidth': return d(58, 288)
    case 'cheekWidth': return d(50, 280)
  }
}

/**
 * Grade a frame and decide whether it is acceptable for the scan.
 * Returns the graded quality and a boolean pass flag with the blocking reason.
 */
export function acceptFrame(
  frame: EngineFrame,
  previousMesh: Mesh | null,
  settings: ScanSettings = DEFAULT_SCAN_SETTINGS,
): { quality: FrameQuality; accept: boolean; rejectReason: string | null } {
  const quality = gradeFrame(frame, settings.quality, previousMesh)
  if (quality.state === 'ready') return { quality, accept: true, rejectReason: null }
  // Head pose, resolution, centering and lighting gate every frame; the
  // caller decides whether to keep waiting (live) or surface the reason.
  return { quality, accept: false, rejectReason: quality.primary }
}

export type { Pose }
