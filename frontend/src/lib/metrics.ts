/**
 * Facial geometry measurements and the scoring pipeline.
 *
 * Input meshes must already be roll-aligned (see pose.ts alignRoll) unless a
 * caller explicitly works with raw landmarks. Measurements are normalized
 * image-space distances; they are 2D approximations of 3D anatomy and the UI
 * presents them as such.
 */
import { LM, MIRROR_PAIRS } from './landmarks'
import type { Mesh, MeshPoint } from './landmarks'
import { dist2d, angleDeg, scoreFromRange } from './geometry'

export type MeshPointAlias = MeshPoint

/** Raw distances/angles taken from one aligned mesh. */
export interface RawMeasurements {
  faceWidth: number
  faceLength: number
  forehead: number
  midface: number
  lowerFace: number
  eyeWidth: number
  interEyeInner: number
  interPupil: number
  eyeHeight: number
  canthalTiltL: number
  canthalTiltR: number
  noseWidth: number
  noseLength: number
  mouthWidth: number
  lipUpper: number
  lipLower: number
  philtrumLen: number
  chinLen: number
  jawWidth: number
  cheekWidth: number
  gonialAngleL: number
  gonialAngleR: number
  browHeight: number
  symmetryErrors: number[]
}

function finitePair(...values: number[]): boolean {
  return values.every((v) => Number.isFinite(v))
}

export function measure(lm: Mesh): RawMeasurements | null {
  if (!lm || lm.length < 478) return null
  const p = (i: number): MeshPoint => lm[i]
  if (!finitePair(p(LM.jawEdgeImageLeft).x, p(LM.jawEdgeImageRight).y, p(LM.chinBottom).y, p(LM.foreheadTop).y)) return null

  const faceWidth = dist2d(p(LM.jawEdgeImageLeft), p(LM.jawEdgeImageRight))
  const faceLength = dist2d(p(LM.foreheadTop), p(LM.chinBottom))
  if (!(faceWidth > 0) || !(faceLength > 0)) return null

  const forehead = dist2d(p(LM.foreheadTop), p(LM.glabella))
  const midface = dist2d(p(LM.glabella), p(LM.noseBase))
  const lowerFace = dist2d(p(LM.noseBase), p(LM.chinBottom))

  const eyeWidth = (dist2d(p(LM.eyeOuterImageLeft), p(LM.eyeInnerImageLeft)) + dist2d(p(LM.eyeInnerImageRight), p(LM.eyeOuterImageRight))) / 2
  const interEyeInner = dist2d(p(LM.eyeInnerImageLeft), p(LM.eyeInnerImageRight))
  const interPupil = dist2d(p(LM.irisImageLeft), p(LM.irisImageRight))
  const eyeHeight = (dist2d(p(LM.eyeUpperImageLeft), p(LM.eyeLowerImageLeft)) + dist2d(p(LM.eyeUpperImageRight), p(LM.eyeLowerImageRight))) / 2

  // Canthal tilt: positive when the outer corner sits HIGHER than the inner
  // corner (y grows downward). |dx| keeps both eyes on one sign convention, so
  // averaging L and R is meaningful (the previous implementation mixed signs).
  const canthalTiltL = tiltDeg(p(LM.eyeInnerImageLeft), p(LM.eyeOuterImageLeft))
  const canthalTiltR = tiltDeg(p(LM.eyeInnerImageRight), p(LM.eyeOuterImageRight))

  const noseWidth = dist2d(p(LM.noseAlaImageLeft), p(LM.noseAlaImageRight))
  const noseLength = dist2d(p(LM.noseBridge), p(LM.noseBase))
  const mouthWidth = dist2d(p(LM.mouthCornerImageLeft), p(LM.mouthCornerImageRight))
  const lipUpper = dist2d(p(LM.upperLipCenter), p(LM.mouthOpenTop))
  const lipLower = dist2d(p(LM.mouthOpenBottom), p(LM.lowerLipBottom))
  const philtrumLen = dist2d(p(LM.philtrumTop), p(LM.upperLipCenter))
  const chinLen = dist2d(p(LM.lowerLipBottom), p(LM.chinBottom))
  const jawWidth = dist2d(p(LM.jawEdgeImageLeft), p(LM.jawEdgeImageRight))
  const cheekWidth = dist2d(p(LM.cheekImageLeft), p(LM.cheekImageRight))

  const gonialAngleL = angleDeg(p(LM.jawEdgeImageLeft), p(LM.chinBottom), p(LM.cheekImageLeft))
  const gonialAngleR = angleDeg(p(LM.jawEdgeImageRight), p(LM.chinBottom), p(LM.cheekImageRight))
  // Brow gap measured from the inner brow point (canonical mirror of 70 is
  // 300; 276 is a temple point and was a mapping error before).
  const browHeight = (dist2d(p(LM.browInnerImageLeft), p(LM.eyeUpperImageLeft)) + dist2d(p(LM.browInnerImageRight), p(LM.eyeUpperImageRight))) / 2

  // Symmetry across the vertical axis through the eye midpoint. The mesh is
  // expected roll-aligned, so the axis is vertical here.
  const axisX = (p(LM.irisImageLeft).x + p(LM.irisImageRight).x) / 2
  const reference = interPupil > 0 ? interPupil : faceWidth
  const symmetryErrors = MIRROR_PAIRS.map(([li, ri]) => {
    const left = p(li)
    const right = p(ri)
    const reflected = { x: 2 * axisX - left.x, y: left.y }
    return dist2d(reflected, right) / reference
  })

  return {
    faceWidth, faceLength, forehead, midface, lowerFace,
    eyeWidth, interEyeInner, interPupil, eyeHeight,
    canthalTiltL, canthalTiltR,
    noseWidth, noseLength, mouthWidth, lipUpper, lipLower,
    philtrumLen, chinLen, jawWidth, cheekWidth,
    gonialAngleL, gonialAngleR, browHeight, symmetryErrors,
  }
}

/** Outer-corner-above-inner tilt in degrees, sign-consistent across both eyes. */
export function tiltDeg(inner: MeshPoint, outer: MeshPoint): number {
  const dx = Math.abs(outer.x - inner.x)
  if (dx === 0) return 0
  // y grows downward: outer higher means inner.y > outer.y -> positive tilt.
  return (Math.atan2(inner.y - outer.y, dx) * 180) / Math.PI
}

export interface Metric {
  id: string
  label: string
  category: CategoryId
  value: number
  ideal: number
  tolerance: number
  score: number
  unit: string
  hint: string
}

export type CategoryId = 'symmetry' | 'thirds' | 'goldenRatio' | 'jawline' | 'cheekbones' | 'eyes' | 'lips' | 'nose' | 'chin'

/**
 * Category weights sum to 100. Category scores are the unweighted mean of
 * their metrics; the composite is the weighted mean over categories that have
 * data (see scoreBreakdown.coverage).
 */
export const CATEGORY_WEIGHTS: Record<CategoryId, number> = {
  symmetry: 20,
  thirds: 15,
  goldenRatio: 15,
  jawline: 12,
  cheekbones: 10,
  eyes: 10,
  lips: 8,
  nose: 6,
  chin: 4,
}

export const CATEGORY_LABELS: Record<CategoryId, string> = {
  symmetry: 'Symmetry',
  thirds: 'Facial thirds',
  goldenRatio: 'Golden ratio',
  jawline: 'Jawline',
  cheekbones: 'Cheekbones',
  eyes: 'Eyes',
  lips: 'Lips',
  nose: 'Nose',
  chin: 'Chin',
}

const PHI = 1.618

export function computeMetrics(m: RawMeasurements): Metric[] {
  const metrics: Metric[] = []
  const add = (
    id: string, label: string, category: CategoryId,
    value: number, ideal: number, tolerance: number,
    unit: string, hint: string,
  ) => {
    metrics.push({ id, label, category, value, ideal, tolerance, score: scoreFromRange(value, ideal, tolerance), unit, hint })
  }

  const faceWtoL = m.faceWidth / m.faceLength

  // Symmetry
  if (m.symmetryErrors.length > 0) {
    const avgErr = m.symmetryErrors.reduce((a, b) => a + b, 0) / m.symmetryErrors.length
    const maxErr = Math.max(...m.symmetryErrors)
    add('symmetry_avg', 'Overall symmetry', 'symmetry', avgErr, 0, 0.32, '', 'Lower value = more symmetric. Mirrored landmark pairs are compared across the vertical midline.')
    add('symmetry_local', 'Local symmetry peaks', 'symmetry', maxErr, 0, 0.45, '', 'The single most asymmetric feature pair drags this down.')
  } else {
    add('symmetry_avg', 'Overall symmetry', 'symmetry', 1, 0, 0.32, '', 'Not enough landmark data to compute.')
  }

  // Facial thirds (ideal: equal thirds)
  const thirdTol = 0.09
  add('thirds_forehead', 'Forehead third', 'thirds', m.forehead / m.faceLength, 1 / 3, thirdTol, '', 'Forehead should be roughly one third of face length.')
  add('thirds_midface', 'Midface third', 'thirds', m.midface / m.faceLength, 1 / 3, thirdTol, '', 'Nose-to-glabella segment should be one third.')
  add('thirds_lower', 'Lower third', 'thirds', m.lowerFace / m.faceLength, 1 / 3, thirdTol, '', 'Nose-to-chin segment should be one third.')

  // Golden ratio metrics
  add('ratio_face', 'Face width / length', 'goldenRatio', faceWtoL, 0.75, 0.08, '', 'Ideal face W:L ratio for many attractiveness models is ~0.75.')
  add('ratio_eye_face', 'Eye width / face width', 'goldenRatio', m.eyeWidth / m.faceWidth, 0.31, 0.04, '', 'Combined eye width relative to face width.')
  add('ratio_nose', 'Nose width / length', 'goldenRatio', m.noseWidth / m.noseLength, 0.62, 0.12, '', 'Nose width-to-length ratio target ~0.62.')
  add('ratio_mouth', 'Mouth width / nose width', 'goldenRatio', m.mouthWidth / m.noseWidth, 1.5, 0.25, '', 'Mouth-to-nose width ratio.')
  add('ratio_phi_face', 'Golden face ratio', 'goldenRatio', m.faceLength / m.faceWidth, PHI * 0.75, 0.1, '', 'Face length approximates phi * width for the classic ideal.')
  add('ratio_interocular', 'Interocular ratio', 'goldenRatio', m.interEyeInner / m.eyeWidth, 1.0, 0.2, '', 'Inner eye distance relative to a single eye width.')

  // Jawline
  add('jaw_width', 'Jaw width / face width', 'jawline', m.jawWidth / m.faceWidth, 0.82, 0.1, '', 'Gonial width to bizygomatic width ratio.')
  add('jaw_gonial', 'Gonial angle', 'jawline', (m.gonialAngleL + m.gonialAngleR) / 2, 124, 8, 'deg', 'Gonial angle ~124deg is the common masculine ideal.')
  add('jaw_defined', 'Jaw-to-face contrast', 'jawline', m.jawWidth / m.cheekWidth, 0.92, 0.1, '', 'Narrower jaw relative to cheekbones reads as more defined.')

  // Cheekbones
  add('cheek_ratio', 'Cheekbone ratio', 'cheekbones', m.cheekWidth / m.faceLength, 1.05, 0.12, '', 'Bizygomatic width relative to face length.')
  add('cheek_face', 'Cheek width / face width', 'cheekbones', m.cheekWidth / m.faceWidth, 1.1, 0.1, '', 'Cheekbones wider than jaw reads as prominent.')

  // Eyes
  add('eye_dist', 'Eye separation', 'eyes', m.interPupil / m.faceWidth, 0.46, 0.05, '', 'Pupil distance relative to face width.')
  add('eye_ratio', 'Eye width / height', 'eyes', m.eyeWidth / m.eyeHeight, 3.1, 0.6, '', 'Eye aspect ratio (W/H).')
  add('eye_tilt', 'Canthal tilt', 'eyes', (m.canthalTiltL + m.canthalTiltR) / 2, 5, 7, 'deg', 'A slightly positive (upward outer corner) tilt is the common preference; wide natural variation exists.')
  add('eye_brow', 'Brow-to-eye gap', 'eyes', m.browHeight / m.eyeHeight, 0.55, 0.25, '', 'Brow height relative to eye height.')

  // Lips
  add('lip_width', 'Lip width ratio', 'lips', m.mouthWidth / m.faceWidth, 0.36, 0.06, '', 'Mouth width relative to face width.')
  add('lip_ratio', 'Lip proportion', 'lips', m.lipUpper / (m.lipLower || 1), 0.75, 0.25, '', 'Upper-to-lower lip ratio.')
  add('lip_philtrum', 'Philtrum length', 'lips', m.philtrumLen / m.noseLength, 0.18, 0.08, '', 'Philtrum relative to nose length.')

  // Nose
  add('nose_length', 'Nose length / face', 'nose', m.noseLength / m.faceLength, 0.36, 0.06, '', 'Nose length relative to face length.')
  add('nose_width_face', 'Nose width / face', 'nose', m.noseWidth / m.faceWidth, 0.21, 0.05, '', 'Nose width relative to face width.')

  // Chin
  add('chin_proj', 'Chin length / face', 'chin', m.chinLen / m.faceLength, 0.16, 0.05, '', 'Chin length relative to face length.')
  add('chin_jaw', 'Chin vs jaw', 'chin', m.chinLen / m.jawWidth, 0.22, 0.08, '', 'Chin-to-jaw relationship.')

  return metrics
}

export interface ScoreBreakdown {
  categories: { id: CategoryId; label: string; score: number; weight: number; hasData: boolean }[]
  /** Weighted mean over categories WITH data, 0..100. */
  composite: number
  /** Legacy band label kept for existing exports; entertainment-oriented. */
  pslBand: number
  /** Fraction of total category weight supported by real measurements (0..1). */
  coverage: number
}

export function scoreBreakdown(metrics: Metric[]): ScoreBreakdown {
  const catScores = new Map<CategoryId, { sum: number; count: number }>()
  for (const metric of metrics) {
    const entry = catScores.get(metric.category) ?? { sum: 0, count: 0 }
    entry.sum += metric.score
    entry.count += 1
    catScores.set(metric.category, entry)
  }

  let weighted = 0
  let weightedTotal = 0
  const categories = (Object.keys(CATEGORY_WEIGHTS) as CategoryId[]).map((id) => {
    const entry = catScores.get(id)
    const hasData = Boolean(entry && entry.count > 0)
    const score = entry && hasData ? entry.sum / entry.count : 0
    // Missing categories no longer silently drag the composite to zero: the
    // weighted mean runs over categories that actually have measurements, and
    // coverage reports how much of the model was supported.
    if (hasData) {
      weighted += score * CATEGORY_WEIGHTS[id]
      weightedTotal += CATEGORY_WEIGHTS[id]
    }
    return { id, label: CATEGORY_LABELS[id], score, weight: CATEGORY_WEIGHTS[id], hasData }
  })

  const compositeScore = Math.round((weighted / (weightedTotal || 1)) * 100)
  const pslBand = Math.max(1, Math.min(10, Math.round(1 + (compositeScore / 100) * 9)))
  return { categories, composite: compositeScore, pslBand, coverage: weightedTotal / 100 }
}

export interface AdviceItem {
  metricId: string
  category: CategoryId
  label: string
  message: string
  severity: 'high' | 'medium' | 'low'
}

export function generateAdvice(metrics: Metric[]): AdviceItem[] {
  return metrics
    .filter((metric) => metric.score < 0.68)
    .sort((a, b) => a.score - b.score)
    .slice(0, 8)
    .map((metric) => {
      const severity = metric.score < 0.4 ? 'high' : metric.score < 0.55 ? 'medium' : 'low'
      return { metricId: metric.id, category: metric.category, label: metric.label, message: metric.hint, severity }
    })
}
