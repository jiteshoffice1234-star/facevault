/**
 * Head pose estimation and roll-corrected landmark alignment.
 *
 * The face transformation matrix MediaPipe emits (when enabled) is a 4x4
 * column-major matrix mapping the canonical face model into image space. Its
 * rotation part decomposes into intrinsic Tait-Bryan angles. When no matrix is
 * available (e.g. synthetic test data), landmark-based proxies are used.
 */
import { LM, type Mesh, type MeshPoint } from './landmarks'
import { dist2d } from './geometry'

export interface Pose {
  /** Rotation about the viewing axis, degrees, positive = image-left eye higher. */
  roll: number
  /** Rotation about the vertical axis, degrees, positive = head turned to viewer-left. */
  yaw: number
  /** Rotation about the horizontal axis, degrees, positive = chin down. */
  pitch: number
}

/** 3x3 rotation extracted from a 4x4 column-major transform matrix. */
function rotation3x3(m: { data: number[]; rows?: number; columns?: number }): number[][] | null {
  const d = m?.data
  if (!Array.isArray(d) || d.length < 16) return null
  // Column-major: element (r, c) lives at d[c * 4 + r].
  const e = (r: number, c: number) => d[c * 4 + r]
  const R = [
    [e(0, 0), e(0, 1), e(0, 2)],
    [e(1, 0), e(1, 1), e(1, 2)],
    [e(2, 0), e(2, 1), e(2, 2)],
  ]
  const mag = Math.hypot(R[0][0], R[1][0], R[2][0])
  if (!Number.isFinite(mag) || mag < 0.9 || mag > 1.1) return null
  return R
}

export function poseFromMatrix(m: { data: number[]; rows?: number; columns?: number } | null | undefined): Pose | null {
  const R = m ? rotation3x3(m) : null
  if (!R) return null
  // Tait-Bryan 3-2-1 decomposition (R = Rx(pitch) * Ry(yaw) * Rz(roll)):
  //   pitch = atan2(-R[1][2], R[2][2]), yaw = asin(R[0][2]), roll = atan2(R[0][1], R[0][0])
  // MediaPipe's exact matrix convention may flip signs; only the magnitudes
  // are load-bearing here, thresholds treat them as monotone indicators.
  const asinClamped = (v: number) => Math.asin(Math.max(-1, Math.min(1, v)))
  const toDeg = (r: number) => (r * 180) / Math.PI
  return {
    pitch: toDeg(Math.atan2(-R[1][2], R[2][2])),
    yaw: toDeg(asinClamped(R[0][2])),
    roll: toDeg(Math.atan2(R[0][1], R[0][0])),
  }
}

/**
 * Landmark-only pose proxies (used when no transform matrix exists).
 * roll: angle of the inter-ocular line from horizontal.
 * yaw: how far the nose midpoint sits from the eye-line midpoint, relative to face width.
 * pitch: how far the nose tip sits off the eye->chin vertical, relative to face height.
 * These are monotone proxies, not calibrated angles; thresholds treat them as such.
 */
export function poseFromLandmarks(mesh: Mesh): Pose {
  const eyeL = mesh[LM.irisImageLeft]
  const eyeR = mesh[LM.irisImageRight]
  const noseTip = mesh[LM.noseTip]
  const jawL = mesh[LM.jawEdgeImageLeft]
  const jawR = mesh[LM.jawEdgeImageRight]

  const roll = (Math.atan2(eyeR.y - eyeL.y, eyeR.x - eyeL.x) * 180) / Math.PI

  const faceWidth = Math.max(dist2d(jawL, jawR), 1e-6)
  const dL = dist2d(noseTip, jawL)
  const dR = dist2d(noseTip, jawR)
  const yaw = ((dL - dR) / faceWidth) * 100

  const chin = mesh[LM.chinBottom]
  const eyeMid = { x: (eyeL.x + eyeR.x) / 2, y: (eyeL.y + eyeR.y) / 2 }
  const upper = dist2d(eyeMid, noseTip)
  const lower = dist2d(noseTip, chin)
  const ratio = (upper + lower) > 0 ? upper / (upper + lower) : 0.5
  const pitch = (ratio - 0.38) * 240

  return { roll, yaw, pitch }
}

/**
 * Rotate every landmark about the image center so the inter-ocular line is
 * horizontal. This removes head roll from all horizontal measurements
 * (widths, symmetry, canthal tilt). Depth is preserved.
 */
export function alignRoll(mesh: Mesh): Mesh {
  if (!mesh || mesh.length < 478) return mesh
  const eyeL = mesh[LM.irisImageLeft]
  const eyeR = mesh[LM.irisImageRight]
  const cx = (eyeL.x + eyeR.x) / 2
  const cy = (eyeL.y + eyeR.y) / 2
  const theta = Math.atan2(eyeR.y - eyeL.y, eyeR.x - eyeL.x)
  // Rotate by -theta so the inter-ocular vector lands on the x axis.
  const cos = Math.cos(-theta)
  const sin = Math.sin(-theta)
  const out: MeshPoint[] = new Array(mesh.length)
  for (let i = 0; i < mesh.length; i++) {
    const p = mesh[i]
    const dx = p.x - cx
    const dy = p.y - cy
    out[i] = {
      x: cx + dx * cos - dy * sin,
      y: cy + dx * sin + dy * cos,
      z: p.z,
    }
  }
  return out
}

/**
 * Similarity-normalize a mesh for cross-frame comparison: translate so the
 * inter-ocular midpoint sits at (0.5, 0.5) and scale so the inter-ocular
 * distance equals `unit` (default 0.25). Roll must already be aligned.
 */
export function normalizeMesh(mesh: Mesh, unit = 0.25): Mesh {
  const eyeL = mesh[LM.irisImageLeft]
  const eyeR = mesh[LM.irisImageRight]
  const cx = (eyeL.x + eyeR.x) / 2
  const cy = (eyeL.y + eyeR.y) / 2
  const iod = Math.max(dist2d(eyeL, eyeR), 1e-6)
  const s = unit / iod
  return mesh.map((p) => ({
    x: 0.5 + (p.x - cx) * s,
    y: 0.5 + (p.y - cy) * s,
    z: p.z * s,
  }))
}
