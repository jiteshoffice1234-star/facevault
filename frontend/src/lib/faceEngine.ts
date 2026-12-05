/**
 * MediaPipe Face Landmarker wrapper.
 *
 * Two singletons: an IMAGE-mode landmarker for uploaded photos and a
 * VIDEO-mode landmarker (with temporal smoothing, blendshapes and facial
 * transformation matrices) for the live scanner. Both share the same WASM
 * fileset; neither is created twice.
 */
import { FilesetResolver, FaceLandmarker } from '@mediapipe/tasks-vision'
import type { Mesh } from './landmarks'
import type { Pose } from './pose'
import { poseFromMatrix } from './pose'

export interface EngineImage {
  width: number
  height: number
  data: Uint8ClampedArray
}

export interface ImageDetection {
  meshes: Mesh[]
  matrixPose: Pose | null
  /** Blendshape scores when the running mode provides them (VIDEO mode). */
  blendshapes: Record<string, number> | null
}

let imageLandmarker: FaceLandmarker | null = null
let videoLandmarker: FaceLandmarker | null = null
let imagePromise: Promise<FaceLandmarker> | null = null
let videoPromise: Promise<FaceLandmarker> | null = null
let filesetPromise: Promise<Awaited<ReturnType<typeof FilesetResolver.forVisionTasks>>> | null = null

// Base-aware paths: works at '/' (local dev, Capacitor) and under a subpath
// like '/facevault/' (GitHub Pages).
const base = import.meta.env.BASE_URL ?? '/'
export const WASM_PATH = `${base}models/wasm`
export const MODEL_PATH = `${base}models/face_landmarker.task`

function getFileset() {
  if (!filesetPromise) {
    filesetPromise = FilesetResolver.forVisionTasks(WASM_PATH)
  }
  return filesetPromise
}

async function create(delegate: 'GPU' | 'CPU', mode: 'IMAGE' | 'VIDEO'): Promise<FaceLandmarker> {
  const fileset = await getFileset()
  return FaceLandmarker.createFromOptions(fileset, {
    baseOptions: { modelAssetPath: MODEL_PATH, delegate },
    outputFaceBlendshapes: mode === 'VIDEO',
    outputFacialTransformationMatrixes: true,
    runningMode: mode,
    numFaces: 2, // allow detecting a second face instead of silently tracking one
  })
}

async function createWithFallback(delegate: 'GPU' | 'CPU', mode: 'IMAGE' | 'VIDEO'): Promise<FaceLandmarker> {
  try {
    return await create(delegate, mode)
  } catch (e) {
    // Only fall back when the delegate itself failed; a missing model file
    // fails for both delegates and should surface.
    if (delegate === 'GPU') {
      const msg = String((e as Error)?.message ?? '')
      if (/delegate|GPU|wasm|instantiate/i.test(msg)) return create('CPU', mode)
    }
    throw e
  }
}

export async function getImageLandmarker(): Promise<FaceLandmarker> {
  if (imageLandmarker) return imageLandmarker
  if (!imagePromise) {
    imagePromise = createWithFallback('GPU', 'IMAGE').then((l) => (imageLandmarker = l)).catch((e) => {
      imagePromise = null
      throw e
    })
  }
  return imagePromise
}

export async function getVideoLandmarker(): Promise<FaceLandmarker> {
  if (videoLandmarker) return videoLandmarker
  if (!videoPromise) {
    videoPromise = createWithFallback('GPU', 'VIDEO').then((l) => (videoLandmarker = l)).catch((e) => {
      videoPromise = null
      throw e
    })
  }
  return videoPromise
}

export async function getLandmarker(): Promise<FaceLandmarker> {
  return getImageLandmarker()
}

/** Reusable scratch canvas for reading pixels off a video element or bitmap. */
let scratch: HTMLCanvasElement | null = null
function scratchCtx(width: number, height: number): CanvasRenderingContext2D {
  if (!scratch) scratch = document.createElement('canvas')
  if (scratch.width !== width || scratch.height !== height) {
    scratch.width = width
    scratch.height = height
  }
  const ctx = scratch.getContext('2d', { willReadFrequently: true })
  if (!ctx) throw new Error('Canvas 2D context unavailable')
  return ctx
}

export function toEngineImage(source: ImageBitmap | HTMLCanvasElement | HTMLVideoElement): EngineImage {
  const w = 'videoWidth' in source ? source.videoWidth : source.width
  const h = 'videoHeight' in source ? source.videoHeight : source.height
  const ctx = scratchCtx(w, h)
  ctx.drawImage(source as CanvasImageSource, 0, 0, w, h)
  const data = ctx.getImageData(0, 0, w, h).data
  return { width: w, height: h, data: new Uint8ClampedArray(data) }
}

export function imageBitmapFromFile(file: File): Promise<ImageBitmap> {
  return createImageBitmap(file, { imageOrientation: 'from-image' })
}

function extractMeshes(result: FaceLandmarkerResultLike): Mesh[] {
  if (!result?.faceLandmarks) return []
  return result.faceLandmarks.map((face) => face.map((pt) => ({ x: pt.x, y: pt.y, z: pt.z ?? 0 })))
}

function extractBlendshapes(result: FaceLandmarkerResultLike): Record<string, number> | null {
  const first = result?.faceBlendshapes?.[0]
  if (!first?.categories) return null
  const out: Record<string, number> = {}
  for (const c of first.categories) out[c.categoryName] = c.score
  return out
}

interface FaceLandmarkerResultLike {
  faceLandmarks?: { x: number; y: number; z?: number }[][]
  faceBlendshapes?: { categories: { categoryName: string; score: number }[] }[]
  facialTransformationMatrixes?: { data: number[]; rows: number; columns: number }[]
}

/** Detect faces in a still image. Deterministic for identical input. */
export async function detectFromImage(source: EngineImage): Promise<ImageDetection | null> {
  const landmarker = await getImageLandmarker()
  const imageData = new ImageData(new Uint8ClampedArray(source.data), source.width, source.height)
  const result = landmarker.detect(imageData) as unknown as FaceLandmarkerResultLike
  const meshes = extractMeshes(result)
  if (meshes.length === 0) return null
  const matrix = result.facialTransformationMatrixes?.[0]
  return { meshes, matrixPose: matrix ? poseFromMatrix(matrix) : null, blendshapes: null }
}

/**
 * Detect faces in a live frame. Accepts a video element or a canvas (the
 * mirrored preview). Call once per frame with a strictly rising timestamp.
 */
export async function detectFromVideo(
  source: HTMLVideoElement | HTMLCanvasElement,
  timestampMs: number,
): Promise<ImageDetection | null> {
  const landmarker = await getVideoLandmarker()
  const result = landmarker.detectForVideo(source, timestampMs) as unknown as FaceLandmarkerResultLike
  const meshes = extractMeshes(result)
  if (meshes.length === 0) return null
  const matrix = result.facialTransformationMatrixes?.[0]
  const pose = matrix ? poseFromMatrix(matrix) : null
  return { meshes, matrixPose: pose, blendshapes: extractBlendshapes(result) }
}

export function releaseLandmarker(): void {
  for (const l of [imageLandmarker, videoLandmarker]) {
    if (l) {
      try {
        l.close()
      } catch {
        /* ignore */
      }
    }
  }
  imageLandmarker = null
  videoLandmarker = null
  imagePromise = null
  videoPromise = null
}
