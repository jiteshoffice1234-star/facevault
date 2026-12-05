/**
 * Scan quality engine.
 *
 * Pure functions that grade one captured frame. No MediaPipe dependency here:
 * callers pass in what the engine produced (landmarks, face count, optional
 * pose matrix/blendshapes). Everything is deterministic for a given frame.
 */
import { LM, type Mesh } from './landmarks'
import { dist2d } from './geometry'
import type { EngineImage } from './faceEngine'
import type { Pose } from './pose'

export interface EngineFrame {
  /** EngineImage of the frame (RGBA). */
  image: EngineImage
  /** Detected meshes; empty when nothing was found. */
  meshes: Mesh[]
  /** Pose from the transform matrix when the engine provided one. */
  matrixPose: Pose | null
  /** Blendshape scores when available (name -> value). */
  blendshapes: Record<string, number> | null
}

export type QualityIssue =
  | 'no-face'
  | 'multiple-faces'
  | 'too-far'
  | 'too-close'
  | 'off-center'
  | 'dark'
  | 'bright'
  | 'low-contrast'
  | 'blurry'
  | 'head-turn'
  | 'head-tilt'
  | 'head-nod'
  | 'eyes-closed'
  | 'unstable'
  | 'low-resolution'

export type QualityState = Extract<
  QualityIssue,
  'no-face' | 'multiple-faces' | 'too-far' | 'too-close' | 'off-center' | 'dark' | 'bright' | 'blurry' | 'head-turn' | 'head-tilt' | 'head-nod' | 'eyes-closed' | 'low-resolution'
> | 'ready'

export interface QualityConfig {
  /** Face height (chin-to-forehead) as a fraction of frame height. */
  minFaceFraction: number
  maxFaceFraction: number
  /** Face-center offset from frame center as a fraction of frame size. */
  maxCenterOffset: number
  /** Grayscale mean luma inside the face box, 0..1. */
  minLuma: number
  maxLuma: number
  minContrast: number
  /** Variance of the Laplacian on a downsampled grayscale, arbitrary units. */
  minSharpness: number
  /** Pose limits in degrees. */
  maxRollDeg: number
  maxYawDeg: number
  maxPitchDeg: number
  /** Blendshape eyeBlink threshold. */
  maxEyeBlink: number
  /** Mean landmark movement between frames, in inter-ocular-distance units. */
  maxMovement: number
}

export const DEFAULT_QUALITY_CONFIG: QualityConfig = {
  minFaceFraction: 0.22,
  maxFaceFraction: 0.9,
  maxCenterOffset: 0.16,
  minLuma: 0.22,
  maxLuma: 0.92,
  minContrast: 0.05,
  minSharpness: 26,
  maxRollDeg: 14,
  maxYawDeg: 18,
  maxPitchDeg: 16,
  maxEyeBlink: 0.55,
  maxMovement: 0.035,
}

export const QUALITY_MESSAGES: Record<QualityIssue | 'ready', string> = {
  'no-face': 'No face detected. Look straight at the camera.',
  'multiple-faces': 'More than one face in frame. Scan alone.',
  'too-far': 'Move closer to the camera.',
  'too-close': 'Move a bit farther back.',
  'off-center': 'Centre your face in the frame.',
  dark: 'Improve the lighting. Face a window or lamp.',
  bright: 'Too much light on your face. Turn away from direct light.',
  'low-contrast': 'The image looks flat. Even, indirect light works best.',
  blurry: 'Hold still. The image is blurry.',
  'head-turn': 'Look straight at the camera.',
  'head-tilt': 'Keep your head level.',
  'head-nod': 'Keep your chin level.',
  'eyes-closed': 'Open your eyes and look at the camera.',
  unstable: 'Hold still.',
  'low-resolution': 'Camera resolution is too low for a reliable scan.',
  ready: 'Face detected. Hold still for the scan.',
}

export interface FrameQuality {
  state: QualityState
  issues: QualityIssue[]
  /** Which issue drives the headline state, highest priority first. */
  primary: QualityIssue | 'ready'
  scores: {
    faceFraction: number
    centerOffset: number
    luma: number
    contrast: number
    sharpness: number
    rollDeg: number
    yawDeg: number
    pitchDeg: number
    movement: number
  }
  overall: number
}

/** Weighted pose limits: weights treat proxy angles as monotone indicators. */
const ISSUE_PRIORITY: QualityIssue[] = [
  'no-face',
  'multiple-faces',
  'low-resolution',
  'too-far',
  'too-close',
  'off-center',
  'dark',
  'bright',
  'blurry',
  'low-contrast',
  'eyes-closed',
  'head-turn',
  'head-tilt',
  'head-nod',
  'unstable',
]

function grayscaleStats(image: EngineImage): { luma: number; contrast: number; clippedDark: number; clippedBright: number } {
  const { data, width, height } = image
  const total = width * height
  let sum = 0
  let sumSq = 0
  let dark = 0
  let bright = 0
  for (let i = 0; i < total; i++) {
    const o = i * 4
    const v = (0.2126 * data[o] + 0.7152 * data[o + 1] + 0.0722 * data[o + 2]) / 255
    sum += v
    sumSq += v * v
    if (v < 0.03) dark++
    if (v > 0.97) bright++
  }
  const mean = sum / total
  const variance = Math.max(sumSq / total - mean * mean, 0)
  return { luma: mean, contrast: Math.sqrt(variance), clippedDark: dark / total, clippedBright: bright / total }
}

/**
 * Laplacian variance on a grayscale downsample: a standard sharpness proxy.
 * Larger = sharper. Pixel values are kept on the 0..255 scale, matching the
 * OpenCV convention the default threshold is calibrated against.
 * Deterministic for a given frame.
 */
export function laplacianVariance(image: EngineImage): number {
  const { data, width, height } = image
  const gray = new Float32Array(width * height)
  for (let i = 0; i < width * height; i++) {
    const o = i * 4
    gray[i] = 0.2126 * data[o] + 0.7152 * data[o + 1] + 0.0722 * data[o + 2]
  }
  let sum = 0
  let sumSq = 0
  let count = 0
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const i = y * width + x
      const lap = 4 * gray[i] - gray[i - 1] - gray[i + 1] - gray[i - width] - gray[i + width]
      sum += lap
      sumSq += lap * lap
      count++
    }
  }
  if (count === 0) return 0
  const mean = sum / count
  return sumSq / count - mean * mean
}

export interface FaceBox {
  minX: number
  minY: number
  maxX: number
  maxY: number
}

export function faceBox(mesh: Mesh): FaceBox {
  let minX = 1
  let minY = 1
  let maxX = 0
  let maxY = 0
  for (const p of mesh) {
    if (p.x < minX) minX = p.x
    if (p.x > maxX) maxX = p.x
    if (p.y < minY) minY = p.y
    if (p.y > maxY) maxY = p.y
  }
  return { minX, minY, maxX, maxY }
}

/**
 * Mean landmark displacement between two meshes, in inter-ocular-distance units.
 * Used to gate capture on stability. Returns Infinity when either mesh is invalid.
 */
export function landmarkMovement(a: Mesh | null, b: Mesh | null): number {
  if (!a || !b || a.length < 478 || b.length < 478) return Infinity
  let sum = 0
  for (let i = 0; i < a.length; i += 4) {
    sum += dist2d(a[i], b[i])
  }
  const n = Math.ceil(a.length / 4)
  const eyeL = b[LM.irisImageLeft]
  const eyeR = b[LM.irisImageRight]
  const iod = Math.max(dist2d(eyeL, eyeR), 1e-6)
  return sum / n / iod
}

/**
 * Grade one frame. `previousMesh` enables the stability check; pass null for
 * the first frame. Never claims landmark-level confidence MediaPipe does not
 * provide - eye state comes from blendshapes when the caller supplies them.
 */
export function gradeFrame(
  frame: EngineFrame | null,
  cfg: QualityConfig = DEFAULT_QUALITY_CONFIG,
  previousMesh: Mesh | null = null,
): FrameQuality {
  if (!frame || frame.meshes.length === 0) {
    return {
      state: 'no-face',
      issues: ['no-face'],
      primary: 'no-face',
      scores: { faceFraction: 0, centerOffset: 1, luma: 0, contrast: 0, sharpness: 0, rollDeg: 0, yawDeg: 0, pitchDeg: 0, movement: 0 },
      overall: 0,
    }
  }
  const issues: QualityIssue[] = []
  const { image, meshes } = frame
  const mesh = meshes[0]

  if (meshes.length > 1) issues.push('multiple-faces')

  // Resolution gate.
  if (Math.min(image.width, image.height) < 240) issues.push('low-resolution')

  const box = faceBox(mesh)
  const faceH = Math.max(box.maxY - box.minY, 0)
  const faceFraction = faceH
  if (faceFraction < cfg.minFaceFraction) issues.push('too-far')
  else if (faceFraction > cfg.maxFaceFraction) issues.push('too-close')

  const cx = (box.minX + box.maxX) / 2
  const cy = (box.minY + box.maxY) / 2
  const centerOffset = Math.hypot(cx - 0.5, cy - 0.5)
  if (centerOffset > cfg.maxCenterOffset) issues.push('off-center')

  // Lighting inside the face box (more relevant than whole-frame luma).
  const region = boxRegion(image, box)
  const stats = grayscaleStats(region)
  const sharpness = laplacianVariance(region)
  if (stats.luma < cfg.minLuma) issues.push('dark')
  else if (stats.luma > cfg.maxLuma) issues.push('bright')
  if (stats.contrast < cfg.minContrast) issues.push('low-contrast')
  if (sharpness < cfg.minSharpness) issues.push('blurry')

  const pose = frame.matrixPose ?? poseProxy(mesh)
  const roll = Math.abs(pose.roll)
  const yaw = Math.abs(pose.yaw)
  const pitch = Math.abs(pose.pitch)
  if (yaw > cfg.maxYawDeg) issues.push('head-turn')
  if (roll > cfg.maxRollDeg) issues.push('head-tilt')
  if (pitch > cfg.maxPitchDeg) issues.push('head-nod')

  if (frame.blendshapes) {
    const blinkL = frame.blendshapes.eyeBlinkLeft ?? 0
    const blinkR = frame.blendshapes.eyeBlinkRight ?? 0
    if (Math.max(blinkL, blinkR) > cfg.maxEyeBlink) issues.push('eyes-closed')
  }

  const movement = previousMesh ? landmarkMovement(previousMesh, mesh) : 0
  if (previousMesh && movement > cfg.maxMovement) issues.push('unstable')

  const primary =
    (issues.find((i) => ISSUE_PRIORITY.includes(i)) as QualityIssue | undefined) ?? 'ready'
  const state: QualityState = primary === 'ready' ? 'ready' : (primary as QualityState)

  const overall = clamp01(
    1 -
      0.35 * (issues.includes('no-face') || issues.includes('multiple-faces') ? 1 : 0) -
      0.18 * (issues.includes('too-far') || issues.includes('too-close') ? 1 : 0) -
      0.12 * (issues.includes('off-center') ? 1 : 0) -
      0.15 * (issues.includes('dark') || issues.includes('bright') ? 1 : 0) -
      0.15 * (issues.includes('blurry') ? 1 : 0) -
      0.08 * (issues.includes('head-turn') || issues.includes('head-tilt') || issues.includes('head-nod') ? 1 : 0) -
      0.08 * (issues.includes('eyes-closed') ? 1 : 0) -
      0.1 * (issues.includes('unstable') ? 1 : 0),
  )

  return {
    state,
    issues,
    primary,
    scores: {
      faceFraction,
      centerOffset,
      luma: stats.luma,
      contrast: stats.contrast,
      sharpness,
      rollDeg: pose.roll,
      yawDeg: pose.yaw,
      pitchDeg: pose.pitch,
      movement,
    },
    overall,
  }
}

function poseProxy(mesh: Mesh): Pose {
  const eyeL = mesh[LM.irisImageLeft]
  const eyeR = mesh[LM.irisImageRight]
  const noseTip = mesh[LM.noseTip]
  const chin = mesh[LM.chinBottom]
  const jawL = mesh[LM.jawEdgeImageLeft]
  const jawR = mesh[LM.jawEdgeImageRight]
  const roll = (Math.atan2(eyeR.y - eyeL.y, eyeR.x - eyeL.x) * 180) / Math.PI
  const faceWidth = Math.max(dist2d(jawL, jawR), 1e-6)
  const dL = dist2d(noseTip, jawL)
  const dR = dist2d(noseTip, jawR)
  const yaw = ((dL - dR) / faceWidth) * 100
  const eyeMidY = (eyeL.y + eyeR.y) / 2
  const chinDist = Math.max(dist2d({ x: noseTip.x, y: eyeMidY }, chin), 1e-6)
  const pitch = (Math.asin(Math.max(-1, Math.min(1, (noseTip.y - eyeMidY) / chinDist))) * 180) / Math.PI
  return { roll, yaw, pitch }
}

function boxRegion(image: EngineImage, box: FaceBox): EngineImage {
  const x0 = Math.max(0, Math.floor(box.minX * image.width))
  const x1 = Math.min(image.width, Math.ceil(box.maxX * image.width))
  const y0 = Math.max(0, Math.floor(box.minY * image.height))
  const y1 = Math.min(image.height, Math.ceil(box.maxY * image.height))
  const w = Math.max(1, x1 - x0)
  const h = Math.max(1, y1 - y0)
  const data = new Uint8ClampedArray(w * h * 4)
  for (let y = 0; y < h; y++) {
    const src = ((y0 + y) * image.width + x0) * 4
    data.set(image.data.subarray(src, src + w * 4), y * w * 4)
  }
  return { width: w, height: h, data }
}

function clamp01(n: number): number {
  return Math.max(0, Math.min(1, n))
}
