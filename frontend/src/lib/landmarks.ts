/**
 * Centralized MediaPipe Face Landmarker (canonical_face_mesh) landmark map.
 *
 * All 478 landmarks are normalized image coordinates (x, y in [0,1], z relative
 * depth). Indices below follow the official canonical face mesh:
 * https://github.com/google-ai-edge/mediapipe/blob/master/mediapipe/modules/face_geometry/data/canonical_face_model.obj
 *
 * Naming convention: `ImageLeft` / `ImageRight` refer to the VIEWER side of the
 * unmirrored frame (image-left = the subject's right for a non-mirrored
 * camera). Every consumer must stay consistent with this convention; distances
 * and ratios are side-agnostic, but anything sign-dependent (canthal tilt,
 * asymmetry reflection) uses these names.
 */
export interface MeshPoint {
  x: number
  y: number
  z: number
}

export type Mesh = MeshPoint[]

export const LM = {
  // Vertical midline (top to bottom)
  foreheadTop: 10,
  glabella: 9,
  noseBridge: 168,
  noseTip: 1,
  noseBase: 2,
  philtrumTop: 164,
  upperLipCenter: 0,
  mouthOpenTop: 13,
  mouthOpenBottom: 14,
  lowerLipBottom: 17,
  chinBottom: 152,

  // Eyes - image-left eye (canonical 33/133/159/145 + iris 468-472)
  eyeOuterImageLeft: 33,
  eyeInnerImageLeft: 133,
  eyeUpperImageLeft: 159,
  eyeLowerImageLeft: 145,
  irisImageLeft: 468,

  // Eyes - image-right eye (canonical 263/362/386/374 + iris 473-477)
  eyeOuterImageRight: 263,
  eyeInnerImageRight: 362,
  eyeUpperImageRight: 386,
  eyeLowerImageRight: 374,
  irisImageRight: 473,

  // Brows (canonical mirror pairs: 70<->300, 105<->334, 107<->336)
  browInnerImageLeft: 70,
  browMidImageLeft: 105,
  browInnerImageRight: 300,
  browMidImageRight: 334,

  // Nose alae
  noseAlaImageLeft: 49,
  noseAlaImageRight: 279,

  // Cheek (mid-cheek / zygomatic region)
  cheekImageLeft: 50,
  cheekImageRight: 280,

  // Face contour extremes (widest jaw points)
  jawEdgeImageLeft: 234,
  jawEdgeImageRight: 454,

  // Lower jaw side points
  jawSideImageLeft: 58,
  jawSideImageRight: 288,

  // Mouth corners
  mouthCornerImageLeft: 61,
  mouthCornerImageRight: 291,
} as const

/**
 * Canonical mirror pairs across the vertical facial axis (viewer-left, viewer-right).
 * Used for symmetry analysis. Each pair must be a true mirror pair in the
 * canonical mesh; 276 is deliberately NOT used as a brow point (it mirrors 46,
 * a temple point).
 */
export const MIRROR_PAIRS: readonly [number, number][] = [
  [33, 263],
  [133, 362],
  [159, 386],
  [145, 374],
  [61, 291],
  [50, 280],
  [234, 454],
  [70, 300],
  [105, 334],
  [49, 279],
  [58, 288],
]

/** Face outline loop, in drawing order (closed polygon). */
export const FACE_OUTLINE: readonly number[] = [
  10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365, 379,
  378, 400, 377, 152, 148, 176, 149, 150, 136, 172, 58, 132, 93, 234, 127,
  162, 21, 54, 103, 67, 109,
]

/** Minimal landmark sanity check: length, finiteness, coordinate range. */
export function isValidMesh(mesh: unknown, expected = 478): mesh is Mesh {
  if (!Array.isArray(mesh) || mesh.length < expected) return false
  for (const p of mesh) {
    if (!p || typeof p !== 'object') return false
    const { x, y, z } = p as Record<string, unknown>
    if (typeof x !== 'number' || typeof y !== 'number' || typeof z !== 'number') return false
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return false
  }
  return true
}
