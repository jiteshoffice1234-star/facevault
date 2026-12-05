import { describe, it, expect } from 'vitest'
import { poseFromLandmarks, poseFromMatrix, alignRoll, normalizeMesh } from '../src/lib/pose'
import { gradeFrame, laplacianVariance, landmarkMovement, DEFAULT_QUALITY_CONFIG } from '../src/lib/quality'
import type { EngineFrame } from '../src/lib/quality'
import { aggregateFrames, median, acceptFrame } from '../src/lib/scan'
import type { ScanCandidate } from '../src/lib/scan'
import { measure, tiltDeg, scoreBreakdown, computeMetrics } from '../src/lib/metrics'
import { analyzeFace } from '../src/lib/analysis'
import { isValidMesh, LM, type Mesh } from '../src/lib/landmarks'

/**
 * Synthetic face generator: a plausible, symmetric front-facing face.
 * Most landmarks fan out inside an oval so faceBox / quality checks behave.
 */
export function makeFaceMesh(): Mesh {
  const lm: Mesh = []
  for (let i = 0; i < 478; i++) {
    // Default: a smooth oval blob of points around the face area.
    const t = (i / 478) * Math.PI * 2
    lm.push({
      x: 0.5 + 0.14 * Math.cos(t),
      y: 0.45 + 0.2 * Math.sin(t),
      z: 0,
    })
  }
  const p = (i: number, x: number, y: number, z = 0) => {
    lm[i] = { x, y, z }
  }
  const eyeY = 0.42
  p(LM.eyeOuterImageLeft, 0.34, eyeY)
  p(LM.eyeOuterImageRight, 0.66, eyeY)
  p(LM.eyeInnerImageLeft, 0.43, eyeY)
  p(LM.eyeInnerImageRight, 0.57, eyeY)
  p(LM.eyeUpperImageLeft, 0.385, eyeY - 0.02)
  p(LM.eyeLowerImageLeft, 0.385, eyeY + 0.02)
  p(LM.eyeUpperImageRight, 0.615, eyeY - 0.02)
  p(LM.eyeLowerImageRight, 0.615, eyeY + 0.02)
  p(LM.irisImageLeft, 0.385, eyeY)
  p(LM.irisImageRight, 0.615, eyeY)
  p(LM.mouthCornerImageLeft, 0.41, 0.62)
  p(LM.mouthCornerImageRight, 0.59, 0.62)
  p(LM.upperLipCenter, 0.5, 0.605)
  p(LM.mouthOpenTop, 0.5, 0.615)
  p(LM.mouthOpenBottom, 0.5, 0.63)
  p(LM.lowerLipBottom, 0.5, 0.645)
  p(LM.philtrumTop, 0.5, 0.575)
  p(LM.chinBottom, 0.5, 0.92)
  p(LM.foreheadTop, 0.5, 0.1)
  p(LM.glabella, 0.5, 0.31)
  p(LM.noseBridge, 0.5, 0.36)
  p(LM.noseBase, 0.5, 0.53)
  p(LM.noseTip, 0.5, 0.51)
  p(LM.noseAlaImageLeft, 0.46, 0.54)
  p(LM.noseAlaImageRight, 0.54, 0.54)
  p(LM.cheekImageLeft, 0.33, 0.38)
  p(LM.cheekImageRight, 0.67, 0.38)
  p(LM.jawEdgeImageLeft, 0.345, 0.72)
  p(LM.jawEdgeImageRight, 0.655, 0.72)
  p(LM.jawSideImageLeft, 0.36, 0.78)
  p(LM.jawSideImageRight, 0.64, 0.78)
  p(LM.browInnerImageLeft, 0.42, 0.315)
  p(LM.browInnerImageRight, 0.58, 0.315)
  p(LM.browMidImageLeft, 0.35, 0.325)
  p(LM.browMidImageRight, 0.65, 0.325)
  return lm
}

/** Deterministic PRNG so tests never flake. */
function mulberry32(seed: number): () => number {
  let a = seed
  return () => {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function rotateMesh(mesh: Mesh, thetaDeg: number): Mesh {
  const t = (thetaDeg * Math.PI) / 180
  const c = Math.cos(t)
  const s = Math.sin(t)
  const cx = 0.5
  const cy = 0.5
  return mesh.map((p) => ({
    x: cx + (p.x - cx) * c - (p.y - cy) * s,
    y: cy + (p.x - cx) * s + (p.y - cy) * c,
    z: p.z,
  }))
}

function makeImage(width: number, height: number, fill: (x: number, y: number) => [number, number, number]): { width: number; height: number; data: Uint8ClampedArray } {
  const data = new Uint8ClampedArray(width * height * 4)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [r, g, b] = fill(x, y)
      const o = (y * width + x) * 4
      data[o] = r
      data[o + 1] = g
      data[o + 2] = b
      data[o + 3] = 255
    }
  }
  return { width, height, data }
}

const flatImage = makeImage(320, 320, () => [128, 128, 128])
// Soft sine texture = visible Laplacian variance.
const texturedImage = makeImage(320, 320, (x, y) => {
  const v = 128 + 60 * Math.sin(x * 0.9) * Math.cos(y * 0.9)
  return [v, v, v]
})
const darkImage = makeImage(320, 320, () => [12, 12, 12])

function frame(mesh: Mesh | null, image = texturedImage, blendshapes: Record<string, number> | null = null, extra: Partial<EngineFrame> = {}): EngineFrame {
  return { image, meshes: mesh ? [mesh] : [], matrixPose: null, blendshapes, ...extra }
}

describe('landmark validation', () => {
  it('rejects short, non-finite and malformed meshes', () => {
    expect(isValidMesh(makeFaceMesh())).toBe(true)
    expect(isValidMesh([])).toBe(false)
    const bad = makeFaceMesh()
    bad[100] = { x: NaN, y: 0.5, z: 0 }
    expect(isValidMesh(bad)).toBe(false)
  })
})

describe('pose', () => {
  it('reads zero pose from a level synthetic face', () => {
    const pose = poseFromLandmarks(makeFaceMesh())
    expect(Math.abs(pose.roll)).toBeLessThan(0.5)
  })

  it('alignRoll levels a rolled face regardless of rotation direction', () => {
    for (const deg of [-18, 12, 30]) {
      const rolled = rotateMesh(makeFaceMesh(), deg)
      const level = alignRoll(rolled)
      const dy = Math.abs(level[LM.irisImageRight].y - level[LM.irisImageLeft].y)
      expect(dy).toBeLessThan(1e-6)
    }
  })

  it('decomposes a known rotation matrix into euler angles', () => {
    const deg = 30
    const t = (deg * Math.PI) / 180
    const c = Math.cos(t)
    const s = Math.sin(t)
    // Column-major 4x4 with a z-rotation.
    const m = { data: [c, s, 0, 0, -s, c, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], rows: 4, columns: 4 }
    const pose = poseFromMatrix(m)
    expect(pose).not.toBeNull()
    // Sign conventions follow MediaPipe's matrix layout; magnitudes are what
    // the quality thresholds consume.
    expect(Math.abs(Math.abs(pose!.roll) - deg)).toBeLessThan(0.5)
    expect(Math.abs(pose!.yaw)).toBeLessThan(0.5)
    expect(Math.abs(pose!.pitch)).toBeLessThan(0.5)
  })

  it('returns null for a malformed matrix', () => {
    expect(poseFromMatrix(null)).toBeNull()
    expect(poseFromMatrix({ data: [1, 2, 3], rows: 4, columns: 4 })).toBeNull()
  })

  it('normalizeMesh pins the inter-ocular distance to the unit', () => {
    const n = normalizeMesh(alignRoll(makeFaceMesh()))
    const d = Math.hypot(n[LM.irisImageRight].x - n[LM.irisImageLeft].x, n[LM.irisImageRight].y - n[LM.irisImageLeft].y)
    expect(d).toBeCloseTo(0.25, 5)
  })
})

describe('quality engine', () => {
  it('grades a good frame as ready', () => {
    const q = gradeFrame(frame(makeFaceMesh()))
    expect(q.state).toBe('ready')
    expect(q.issues).toHaveLength(0)
    expect(q.overall).toBeGreaterThan(0.8)
  })

  it('detects no face', () => {
    const q = gradeFrame(frame(null))
    expect(q.state).toBe('no-face')
  })

  it('flags a tiny face as too far', () => {
    const small = makeFaceMesh().map((p) => ({ x: 0.5 + (p.x - 0.5) * 0.12, y: 0.5 + (p.y - 0.5) * 0.12, z: p.z }))
    const q = gradeFrame(frame(small))
    expect(q.issues).toContain('too-far')
  })

  it('flags an off-center face', () => {
    const shifted = makeFaceMesh().map((p) => ({ x: p.x + 0.3, y: p.y, z: p.z }))
    const q = gradeFrame(frame(shifted))
    expect(q.issues).toContain('off-center')
  })

  it('flags dark lighting', () => {
    const q = gradeFrame(frame(makeFaceMesh(), darkImage))
    expect(q.issues).toContain('dark')
  })

  it('flags blur on a flat image', () => {
    const q = gradeFrame(frame(makeFaceMesh(), flatImage))
    expect(q.issues).toContain('blurry')
  })

  it('sharpness metric separates flat and textured frames', () => {
    expect(laplacianVariance(texturedImage)).toBeGreaterThan(laplacianVariance(flatImage) * 3)
  })

  it('flags closed eyes from blendshapes', () => {
    const q = gradeFrame(frame(makeFaceMesh(), texturedImage, { eyeBlinkLeft: 0.95, eyeBlinkRight: 0.93 }))
    expect(q.issues).toContain('eyes-closed')
  })

  it('flags head tilt and head turn', () => {
    const tilted = rotateMesh(makeFaceMesh(), 25)
    const qTilt = gradeFrame(frame(tilted))
    expect(qTilt.issues.some((i) => i === 'head-tilt' || i === 'head-turn')).toBe(true)

    const turned = makeFaceMesh().map((p) => ({ x: 0.5 + (p.x - 0.5) * 0.9 + 0.02, y: p.y, z: p.z }))
    // Force a yaw proxy over the limit by moving the nose tip off-center.
    turned[LM.noseTip] = { x: 0.62, y: 0.51, z: 0 }
    const qTurn = gradeFrame(frame(turned))
    expect(qTurn.issues).toContain('head-turn')
  })

  it('flags unstable frames via landmark movement', () => {
    const prev = makeFaceMesh()
    const moved = makeFaceMesh().map((p) => ({ x: p.x + 0.06, y: p.y, z: p.z }))
    expect(landmarkMovement(prev, moved)).toBeGreaterThan(DEFAULT_QUALITY_CONFIG.maxMovement)
    const q = gradeFrame(frame(moved), DEFAULT_QUALITY_CONFIG, prev)
    expect(q.issues).toContain('unstable')
  })

  it('is deterministic for identical frames', () => {
    const a = gradeFrame(frame(makeFaceMesh()))
    const b = gradeFrame(frame(makeFaceMesh()))
    expect(a).toEqual(b)
  })
})

describe('multi-frame aggregation', () => {
  function candidates(count: number, noise = 0.002, seed = 7): ScanCandidate[] {
    const rand = mulberry32(seed)
    const base = makeFaceMesh()
    const out: ScanCandidate[] = []
    for (let i = 0; i < count; i++) {
      const mesh = base.map((p) => ({
        x: p.x + (rand() - 0.5) * noise,
        y: p.y + (rand() - 0.5) * noise,
        z: p.z,
      }))
      out.push({
        frame: frame(mesh),
        quality: { state: 'ready', issues: [], primary: 'ready', scores: { faceFraction: 0.5, centerOffset: 0.02, luma: 0.5, contrast: 0.1, sharpness: 60, rollDeg: 0, yawDeg: 1, pitchDeg: 1, movement: 0.005 }, overall: 0.95 },
        mesh,
        capturedAt: i * 100,
      })
    }
    return out
  }

  it('aggregates noisy frames close to the true mesh', () => {
    const base = normalizeMesh(alignRoll(makeFaceMesh()))
    const result = aggregateFrames(candidates(6, 0.004))
    expect(result).not.toBeNull()
    const { mesh, reliability } = result!
    const avg = mesh.reduce((a, p, i) => a + Math.hypot(p.x - base[i].x, p.y - base[i].y), 0) / mesh.length
    expect(avg).toBeLessThan(0.004)
    expect(reliability.band).toBe('high')
    expect(reliability.framesUsed).toBeGreaterThanOrEqual(3)
  })

  it('rejects an outlier frame', () => {
    const list = candidates(6, 0.002)
    // A GLOBAL shift vanishes after eye-anchored normalization, so the outlier
    // must be a LOCAL deformation (nose and mouth region warped).
    const outlierMesh = makeFaceMesh().map((p, i) => {
      const local: number[] = [LM.noseTip, LM.noseBase, LM.upperLipCenter, LM.lowerLipBottom, LM.mouthCornerImageLeft, LM.mouthCornerImageRight]
      return local.includes(i) ? { x: p.x + 0.1, y: p.y + 0.06, z: p.z } : p
    })
    list.push({ frame: frame(outlierMesh), quality: { state: 'ready', issues: [], primary: 'ready', scores: { faceFraction: 0.5, centerOffset: 0.02, luma: 0.5, contrast: 0.1, sharpness: 60, rollDeg: 0, yawDeg: 1, pitchDeg: 1, movement: 0.005 }, overall: 0.95 }, mesh: outlierMesh, capturedAt: 999 })
    const result = aggregateFrames(list)!
    expect(result.reliability.framesUsed).toBeLessThan(list.length)
  })

  it('is deterministic: identical input, identical output', () => {
    const a = aggregateFrames(candidates(6, 0.004))!
    const b = aggregateFrames(candidates(6, 0.004))!
    expect(a.mesh).toEqual(b.mesh)
    expect(a.reliability).toEqual(b.reliability)
  })

  it('returns null when no valid mesh is present', () => {
    expect(aggregateFrames([])).toBeNull()
  })

  it('acceptFrame gates on quality', () => {
    const good = acceptFrame(frame(makeFaceMesh()), null)
    expect(good.accept).toBe(true)
    const bad = acceptFrame(frame(makeFaceMesh(), darkImage), null)
    expect(bad.accept).toBe(false)
    expect(bad.rejectReason).toBe('dark')
  })
})

describe('measurement fixes', () => {
  it('canthal tilt is positive when the outer corner is higher, both eyes', () => {
    const innerL = { x: 0.43, y: 0.45, z: 0 }
    const outerL = { x: 0.34, y: 0.43, z: 0 }
    expect(tiltDeg(innerL, outerL)).toBeGreaterThan(0)
    const innerR = { x: 0.57, y: 0.45, z: 0 }
    const outerR = { x: 0.66, y: 0.43, z: 0 }
    expect(tiltDeg(innerR, outerR)).toBeGreaterThan(0)
    expect(tiltDeg(innerL, outerL)).toBeCloseTo(tiltDeg(innerR, outerR), 3)
  })

  it('measure() is invariant to roll after alignment', () => {
    const level = measure(alignRoll(makeFaceMesh()))!
    const rolled = measure(alignRoll(rotateMesh(makeFaceMesh(), 15)))!
    expect(rolled.faceWidth).toBeCloseTo(level.faceWidth, 2)
    expect(rolled.cheekWidth).toBeCloseTo(level.cheekWidth, 2)
    expect(Math.abs(rolled.symmetryErrors[0] - level.symmetryErrors[0])).toBeLessThan(0.02)
  })

  it('brow gap uses the true mirror pair (300, not 276)', () => {
    const mesh = makeFaceMesh()
    // 276 sits far away from the brow; if the code used it the gap would blow up.
    mesh[276] = { x: 0.2, y: 0.9, z: 0 }
    mesh[300] = { x: 0.58, y: 0.315, z: 0 }
    const m = measure(alignRoll(mesh))!
    expect(m.browHeight).toBeLessThan(0.2)
  })

  it('composite ignores categories without data instead of zeroing them', () => {
    const mesh = makeFaceMesh()
    const analysis = analyzeFace(mesh)
    // All nine categories have data on a full mesh.
    expect(analysis.breakdown.coverage).toBe(1)
    // Drop every "lips" metric and the composite must stay close, not crash to 0.
    const withoutLips = analysis.metrics.filter((m) => m.category !== 'lips')
    const reduced = scoreBreakdown(withoutLips)
    expect(reduced.coverage).toBeLessThan(1)
    expect(reduced.composite).toBeGreaterThan(0)
  })

  it('scoreFromRange guards zero tolerance', () => {
    const m = computeMetrics(measure(alignRoll(makeFaceMesh()))!)
    expect(m.every((metric) => Number.isFinite(metric.score))).toBe(true)
  })

  it('median is exact for even and odd inputs', () => {
    expect(median([1, 2, 3])).toBe(2)
    expect(median([1, 2, 3, 4])).toBe(2.5)
  })
})
