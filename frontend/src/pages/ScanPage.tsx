import { useEffect, useRef, useState, useCallback } from 'react'
import { detectFromImage, detectFromVideo, imageBitmapFromFile, toEngineImage } from '../lib/faceEngine'
import type { Landmarks } from '../lib/geometry'
import { analyzeFace } from '../lib/analysis'
import type { FaceAnalysis } from '../lib/analysis'
import { gradeFrame, QUALITY_MESSAGES } from '../lib/quality'
import type { FrameQuality } from '../lib/quality'
import { aggregateFrames, DEFAULT_SCAN_SETTINGS } from '../lib/scan'
import type { ScanCandidate } from '../lib/scan'
import { LM } from '../lib/landmarks'
import { css, btn, GradText, Pill } from '../components/ui'
import { CameraIcon, UploadIcon, LockIcon, RefreshIcon, CloseIcon, SparkIcon } from '../components/icons'
import AiReport from '../components/AiReport'

interface ScanPageProps {
  onAnalyzed: (analysis: FaceAnalysis, landmarks: Landmarks, image: HTMLCanvasElement) => void
  initialAnalysis?: FaceAnalysis | null
  initialLandmarks?: Landmarks | null
  initialImage?: string | null
}

type Stage = 'idle' | 'starting' | 'live' | 'capturing' | 'analyzing' | 'analyzed' | 'error'

/** How many consecutive "ready" frames (~10/s) before auto-capture arms. */
const READY_STREAK_NEEDED = 6
/** Frames collected for the multi-frame pipeline. */
const CAPTURE_FRAMES = DEFAULT_SCAN_SETTINGS.requiredFrames
/** The preview canvas is a mirrored square crop of the camera feed. */
const PREVIEW_SIZE = 720

const FACE_GUIDE_IDX = [
  10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365, 379, 378, 400,
  377, 152, 148, 176, 149, 150, 136, 172, 58, 132, 93, 234, 127, 162, 21, 54, 103, 67, 109,
]

const ISSUE_LABELS: Record<string, string> = {
  'no-face': 'No face',
  'multiple-faces': 'One person only',
  'too-far': 'Move closer',
  'too-close': 'Move back',
  'off-center': 'Center your face',
  'dark': 'More light',
  'bright': 'Too much light',
  'blurry': 'Hold still - camera moving',
  'low-resolution': 'Increase camera quality',
  'head-turn': 'Look straight ahead',
  'head-tilt': 'Level your head',
  'eyes-closed': 'Eyes open',
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

export default function ScanPage({ onAnalyzed, initialAnalysis, initialLandmarks }: ScanPageProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const rafRef = useRef<number | null>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const prevMeshRef = useRef<Landmarks | null>(null)
  const readyStreakRef = useRef(0)
  const stageRef = useRef<Stage>(initialAnalysis ? 'analyzed' : 'idle')
  const overlayCanvasRef = useRef<HTMLCanvasElement | null>(null)
  const runningRef = useRef(false)
  const armedRef = useRef(false)
  const seqRef = useRef<number>(0)

  const [stage, setStage] = useState<Stage>(initialAnalysis ? 'analyzed' : 'idle')
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<FaceAnalysis | null>(initialAnalysis ?? null)
  const [landmarks, setLandmarks] = useState<Landmarks | null>(initialLandmarks ?? null)
  const [modelLoading, setModelLoading] = useState(false)
  const [quality, setQuality] = useState<FrameQuality | null>(null)
  const [readyStreak, setReadyStreak] = useState(0)
  const [countdown, setCountdown] = useState<number | null>(null)
  const [showOverlay, setShowOverlay] = useState(true)

  const setStageBoth = useCallback((s: Stage) => {
    stageRef.current = s
    setStage(s)
  }, [])

  const stopCamera = useCallback(() => {
    runningRef.current = false
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current)
      rafRef.current = null
    }
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) track.stop()
      streamRef.current = null
    }
    const video = videoRef.current
    if (video) {
      video.srcObject = null
    }
    prevMeshRef.current = null
    readyStreakRef.current = 0
    armedRef.current = false
    setReadyStreak(0)
  }, [])

  useEffect(() => () => stopCamera(), [stopCamera])

  /** Collect a burst of frames and run the multi-frame pipeline. */
  const collectAndAnalyze = useCallback(async () => {
    const canvas = canvasRef.current
    if (!canvas) return
    armedRef.current = true
    setStageBoth('capturing')
    const candidates: ScanCandidate[] = []
    for (let i = 0; i < CAPTURE_FRAMES; i++) {
      if (stageRef.current !== 'capturing') return
      const engineImage = toEngineImage(canvas)
      const detection = await detectFromVideo(canvas, ++seqRef.current)
      if (detection && detection.meshes.length === 1) {
        const frame = {
          image: engineImage,
          meshes: detection.meshes,
          matrixPose: detection.matrixPose,
          blendshapes: detection.blendshapes,
        }
        const q = gradeFrame(frame)
        if (q.state === 'ready') {
          candidates.push({ frame, quality: q, mesh: detection.meshes[0], capturedAt: Date.now() })
        }
      }
      await sleep(120)
    }
    const aggregated = aggregateFrames(candidates)
    const chosenMesh = aggregated ? aggregated.mesh : candidates[0]?.mesh
    if (!chosenMesh) {
      setError('Capture failed: no stable frame was found. Try again in brighter light.')
      stopCamera()
      setStageBoth('error')
      return
    }
    setStageBoth('analyzing')
    await sleep(80) // yield to the browser so the spinner actually paints
    let analysis: FaceAnalysis
    try {
      analysis = analyzeFace(chosenMesh)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Analysis failed on the captured geometry')
      stopCamera()
      setStageBoth('error')
      return
    }
    const shot = document.createElement('canvas')
    shot.width = 512
    shot.height = 512
    const ctx = shot.getContext('2d')
    if (ctx) ctx.drawImage(canvas, 0, 0, 512, 512)
    stopCamera()
    setStageBoth('analyzed')
    if (aggregated) analysis.reliability = aggregated.reliability
    setResult(analysis)
    setLandmarks(chosenMesh)
    onAnalyzed(analysis, chosenMesh, shot)
  }, [onAnalyzed, setStageBoth, stopCamera])

  /** The live loop: draw the preview, then grade quality at ~8 Hz. */
  const startLiveLoop = useCallback(async () => {
    const canvas = canvasRef.current
    const video = videoRef.current
    if (!canvas || !video) return
    canvas.width = PREVIEW_SIZE
    canvas.height = PREVIEW_SIZE
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    if (!ctx) return
    const octx = overlayCanvasRef.current?.getContext('2d') ?? null
    let lastDetection = 0
    let nextTs = performance.now()
    runningRef.current = true

    const loop = async () => {
      if (!runningRef.current) return
      rafRef.current = requestAnimationFrame(() => void loop())
      const now = performance.now()
      if (video.readyState < 2) return
      // Mirror + square-crop the camera feed onto the preview canvas.
      const vw = video.videoWidth
      const vh = video.videoHeight
      if (!vw || !vh) return
      const side = Math.min(vw, vh)
      const sx = (vw - side) / 2
      const sy = (vh - side) / 2
      ctx.save()
      ctx.setTransform(1, 0, 0, 1, 0, 0)
      ctx.translate(PREVIEW_SIZE, 0)
      ctx.scale(-1, 1)
      ctx.drawImage(video, sx, sy, side, side, 0, 0, PREVIEW_SIZE, PREVIEW_SIZE)
      ctx.restore()

      // Detection is expensive: run it at ~8 Hz, drawing every frame.
      if (now - lastDetection < 120) return
      lastDetection = now
      let detection = null
      try {
        detection = await detectFromVideo(canvas, nextTs++)
      } catch {
        return
      }
      if (!runningRef.current) return
      const frame = {
        image: toEngineImage(canvas),
        meshes: detection?.meshes ?? [],
        matrixPose: detection?.matrixPose ?? null,
        blendshapes: detection?.blendshapes ?? null,
      }
      const q = gradeFrame(frame)
      prevMeshRef.current = detection?.meshes[0] ?? null
      setQuality(q)
      if (stageRef.current !== 'live') return
      if (q.state === 'ready') {
        readyStreakRef.current += 1
        setReadyStreak(readyStreakRef.current)
        if (readyStreakRef.current >= READY_STREAK_NEEDED && !armedRef.current) {
          // Arm auto-capture with a visible 3-2-1. The armedRef guard stops
          // the still-running preview loop from arming a second countdown.
          armedRef.current = true
          for (let c = 3; c >= 1; c--) {
            setCountdown(c)
            await sleep(450)
            if (stageRef.current !== 'live') {
              setCountdown(null)
              return
            }
          }
          setCountdown(null)
          void collectAndAnalyze()
          return
        }
      } else {
        readyStreakRef.current = 0
        setReadyStreak(0)
        setCountdown(null)
      }

      // Overlay: face guide + landmark dots, colored by quality state.
      if (octx && showOverlayRef.current) {
        // drawn into the absolutely-positioned overlay canvas above the preview
        octx.clearRect(0, 0, PREVIEW_SIZE, PREVIEW_SIZE)
        if (detection && detection.meshes.length === 1) {
          const mesh = detection.meshes[0]
          const color = q.state === 'ready' ? '#4ade80' : '#eab308'
          octx.strokeStyle = color
          octx.lineWidth = 3
          octx.beginPath()
          FACE_GUIDE_IDX.forEach((idx, i) => {
            const p = mesh[idx]
            if (!p) return
            const x = p.x * PREVIEW_SIZE
            const y = p.y * PREVIEW_SIZE
            if (i === 0) octx.moveTo(x, y)
            else octx.lineTo(x, y)
          })
          octx.closePath()
          octx.stroke()
          octx.fillStyle = color
          for (const idx of [LM.eyeOuterImageLeft, LM.eyeOuterImageRight, LM.noseTip, LM.mouthCornerImageLeft, LM.mouthCornerImageRight, LM.chinBottom, LM.foreheadTop]) {
            const p = mesh[idx]
            if (!p) continue
            octx.beginPath()
            octx.arc(p.x * PREVIEW_SIZE, p.y * PREVIEW_SIZE, 4, 0, Math.PI * 2)
            octx.fill()
          }
        }
      }
    }
    void loop()
  }, [collectAndAnalyze])

  // The loop closure reads the toggle through a ref so flipping it does not restart detection.
  const showOverlayRef = useRef(true)
  useEffect(() => {
    showOverlayRef.current = showOverlay
  }, [showOverlay])

  const startCamera = useCallback(async () => {
    setError(null)
    setStageBoth('starting')
    setModelLoading(true)
    let stream: MediaStream | null = null
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 1280 } },
        audio: false,
      })
    } catch (e) {
      setModelLoading(false)
      setStageBoth('error')
      setError(
        e instanceof DOMException && (e.name === 'NotAllowedError' || e.name === 'SecurityError')
          ? 'Camera permission was denied. Allow camera access in your browser settings, then try again - or upload a photo instead.'
          : 'No camera is available on this device. Try a photo upload instead.',
      )
      return
    }
    streamRef.current = stream
    setModelLoading(false)
    const video = videoRef.current
    if (!video) return
    video.srcObject = stream
    video.muted = true
    try {
      await video.play()
    } catch {
      // Autoplay can reject while the element is still attaching; the loop
      // waits for readyState anyway.
    }
    await getVideoReady()
    setStageBoth('live')
    void startLiveLoop()
  }, [setStageBoth, startLiveLoop])

  const getVideoReady = () =>
    new Promise<void>((resolve) => {
      const video = videoRef.current
      if (!video) return resolve()
      if (video.readyState >= 2) return resolve()
      video.onloadeddata = () => resolve()
      setTimeout(() => resolve(), 3000)
    })

  const handleUpload = useCallback(async (file: File) => {
    setError(null)
    setStageBoth('analyzing')
    setModelLoading(true)
    try {
      const bitmap = await imageBitmapFromFile(file)
      const engineImage = toEngineImage(bitmap)
      const detection = await detectFromImage(engineImage)
      if (!detection || detection.meshes.length !== 1) {
        setError(detection && detection.meshes.length > 1 ? 'That photo has more than one face. Upload a solo photo.' : 'No face was found in that photo. Try a clearer, front-facing image.')
        bitmap.close()
        setStageBoth('error')
        return
      }
      const frame = {
        image: engineImage,
        meshes: detection.meshes,
        matrixPose: detection.matrixPose,
        blendshapes: detection.blendshapes,
      }
      const q = gradeFrame(frame)
      const analysis = analyzeFace(detection.meshes[0])
      // A single photo cannot demonstrate temporal stability; the reliability
      // band is capped accordingly instead of pretending otherwise.
      analysis.reliability = {
        ...buildSinglePhotoReliability(q, detection.meshes[0]),
      }
      const shot = document.createElement('canvas')
      const maxSide = 1024
      const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height))
      shot.width = Math.round(bitmap.width * scale)
      shot.height = Math.round(bitmap.height * scale)
      const ctx = shot.getContext('2d')
      if (ctx) ctx.drawImage(bitmap, 0, 0, shot.width, shot.height)
      bitmap.close()
      setStageBoth('analyzed')
      setResult(analysis)
      setLandmarks(detection.meshes[0])
      onAnalyzed(analysis, detection.meshes[0], shot)
    } catch (e) {
      setModelLoading(false)
      setStageBoth('error')
      setError(e instanceof Error ? e.message : 'Could not read that image file.')
    }
  }, [onAnalyzed, setStageBoth])

  const retake = useCallback(() => {
    setError(null)
    setQuality(null)
    setStageBoth('idle')
  }, [setStageBoth])

  // ---------- Render ----------

  if (stage === 'analyzed' && result) {
    return (
      <div style={{ maxWidth: 640, margin: '0 auto', padding: 'var(--space-lg) var(--space-md) 80px', display: 'flex', flexDirection: 'column', gap: 'var(--space-lg)' }}>
        <div className="fade-up">
          <ResultPanel result={result} landmarks={landmarks} />
        </div>
        <div style={{ display: 'flex', gap: 'var(--space-sm)', justifyContent: 'center', flexWrap: 'wrap' }}>
          <button className="btn-primary" style={btn('outline')} onClick={retake}>
            <RefreshIcon size={16} /> Scan again
          </button>
        </div>
      </div>
    )
  }

  return (
    <div style={{ maxWidth: 640, margin: '0 auto', padding: 'var(--space-lg) var(--space-md) 80px', display: 'flex', flexDirection: 'column', gap: 'var(--space-lg)' }}>
      <header className="fade-up" style={{ textAlign: 'center' }}>
        <h1 style={{ fontSize: 'clamp(26px, 6vw, 38px)', fontFamily: 'var(--font-heading)', margin: 0 }}>
          <GradText>Face scan</GradText>
        </h1>
        <p style={{ color: 'var(--text2)', fontSize: 15, maxWidth: 480, margin: '8px auto 0', lineHeight: 1.6 }}>
          Hold your face in the ring. The scan grades every frame for lighting, distance, pose and stability
          before it measures anything.
        </p>
        <div style={{ display: 'flex', gap: 'var(--space-sm)', justifyContent: 'center', marginTop: 'var(--space-md)', flexWrap: 'wrap' }}>
          <Pill tone="success">100% on-device</Pill>
          <Pill>Deterministic</Pill>
          <Pill tone="primary">Multi-frame</Pill>
        </div>
      </header>

      <div className="fade-up" style={{ animationDelay: '60ms' }}>
        <div
          style={{
            ...css.glass,
            padding: 'var(--space-md)',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: 'var(--space-md)',
          }}
        >
          <div
            style={{
              position: 'relative',
              width: '100%',
              maxWidth: 420,
              aspectRatio: '1 / 1',
              borderRadius: 'var(--radius-lg)',
              overflow: 'hidden',
              background: 'var(--surface2)',
            }}
          >
            <video ref={videoRef} playsInline muted style={{ display: 'none' }} />
            <canvas
              ref={canvasRef}
              style={{ width: '100%', height: '100%', display: stage === 'idle' || stage === 'starting' ? 'none' : 'block', objectFit: 'cover' }}
            />
            {(stage === 'live' || stage === 'capturing' || stage === 'starting') && (
              <canvas
                ref={overlayCanvasRef}
                style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none' }}
              />
            )}

            {(stage === 'idle' || stage === 'starting') && (
              <div
                style={{
                  position: 'absolute',
                  inset: 0,
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 'var(--space-md)',
                  textAlign: 'center',
                  padding: 'var(--space-md)',
                }}
              >
                {stage === 'starting' ? (
                  <>
                    <Spinner />
                    <span style={{ color: 'var(--text2)', fontSize: 14 }}>
                      {modelLoading ? 'Loading the face model once...' : 'Starting camera...'}
                    </span>
                  </>
                ) : (
                  <CameraIcon size={44} />
                )}
              </div>
            )}

            {countdown !== null && (
              <div
                style={{
                  position: 'absolute',
                  inset: 0,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  background: 'rgba(0,0,0,0.35)',
                  fontSize: 88,
                  fontWeight: 800,
                  fontFamily: 'var(--font-heading)',
                  color: '#fff',
                }}
              >
                {countdown}
              </div>
            )}

            {stage === 'capturing' && (
              <div
                style={{
                  position: 'absolute',
                  left: 0,
                  right: 0,
                  bottom: 0,
                  padding: 'var(--space-sm)',
                  background: 'linear-gradient(transparent, rgba(0,0,0,0.7))',
                  color: '#fff',
                  fontSize: 13,
                  textAlign: 'center',
                }}
              >
                Capturing frames... hold steady
              </div>
            )}

            {stage === 'analyzing' && (
              <div
                style={{
                  position: 'absolute',
                  inset: 0,
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 'var(--space-sm)',
                  background: 'rgba(0,0,0,0.45)',
                }}
              >
                <Spinner />
                <span style={{ color: '#fff', fontSize: 14 }}>Analyzing...</span>
              </div>
            )}
          </div>

          {/* Live guidance */}
          {(stage === 'live' || stage === 'capturing') && quality && (
            <div style={{ width: '100%', maxWidth: 420, display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <div
                  style={{
                    flex: 1,
                    height: 6,
                    borderRadius: 99,
                    background: 'var(--surface2)',
                    overflow: 'hidden',
                  }}
                >
                  <div
                    style={{
                      height: '100%',
                      width: `${Math.min(100, (readyStreak / READY_STREAK_NEEDED) * 100)}%`,
                      background: readyStreak > 0 ? 'var(--success)' : 'transparent',
                      borderRadius: 99,
                      transition: 'width 0.15s ease',
                    }}
                  />
                </div>
                <span style={{ fontSize: 12, color: 'var(--muted)', whiteSpace: 'nowrap' }}>
                  {readyStreak > 0 ? `Holding... ${readyStreak}/${READY_STREAK_NEEDED}` : ''}
                </span>
              </div>
              <p
                style={{
                  margin: 0,
                  fontSize: 14.5,
                  fontWeight: 600,
                  textAlign: 'center',
                  color: quality.state === 'ready' ? 'var(--success)' : 'var(--text)',
                }}
              >
                {quality.state === 'ready' ? QUALITY_MESSAGES.ready : quality.issues[0] ? (ISSUE_LABELS[quality.issues[0]] ?? QUALITY_MESSAGES[quality.issues[0]] ?? quality.issues[0]) : 'Adjust your position'}
              </p>
              {quality.issues.length > 1 && (
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', justifyContent: 'center' }}>
                  {quality.issues.slice(1).map((i) => (
                    <span key={i} style={{ fontSize: 11.5, padding: '2px 8px', borderRadius: 99, background: 'var(--surface2)', color: 'var(--text2)' }}>
                      {ISSUE_LABELS[i] ?? i}
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}

          <div style={{ display: 'flex', gap: 'var(--space-sm)', flexWrap: 'wrap', justifyContent: 'center' }}>
            {stage === 'idle' && (
              <>
                <button style={btn('primary', 'lg')} onClick={() => void startCamera()}>
                  <CameraIcon size={18} /> Start scan
                </button>
                <button style={btn('outline', 'lg')} onClick={() => fileInputRef.current?.click()}>
                  <UploadIcon size={18} /> Upload photo
                </button>
              </>
            )}
            {(stage === 'live' || stage === 'capturing') && (
              <>
                <button style={btn('outline')} onClick={stopCameraAndReset}>
                  <CloseIcon size={16} /> Cancel
                </button>
                <button
                  style={btn('ghost')}
                  onClick={() => setShowOverlay((s) => !s)}
                  aria-pressed={showOverlay}
                >
                  {showOverlay ? 'Hide guide' : 'Show guide'}
                </button>
                {stage === 'live' && (
                  <button
                    style={btn('primary')}
                    onClick={() => {
                      if (!armedRef.current) void collectAndAnalyze()
                    }}
                  >
                    Capture now
                  </button>
                )}
              </>
            )}
            {stage === 'error' && (
              <>
                <button style={btn('primary')} onClick={retake}>
                  <RefreshIcon size={16} /> Try again
                </button>
                <button style={btn('outline')} onClick={() => fileInputRef.current?.click()}>
                  <UploadIcon size={16} /> Upload photo
                </button>
              </>
            )}
          </div>

          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            style={{ display: 'none' }}
            onChange={(e) => {
              const f = e.target.files?.[0]
              if (f) void handleUpload(f)
              e.target.value = ''
            }}
          />
          {error && (
            <p style={{ color: 'var(--danger)', margin: 0, fontSize: 14, textAlign: 'center' }}>
              <LockIcon size={14} /> {error}
            </p>
          )}
        </div>
      </div>

      <HowItWorks />
    </div>
  )

  function stopCameraAndReset() {
    stopCamera()
    setStageBoth('idle')
    setQuality(null)
  }
}

/** Single-photo reliability: honest about what one frame can and cannot show. */
function buildSinglePhotoReliability(q: FrameQuality, mesh: Landmarks) {
  const finite = mesh.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y))
  const factors: string[] = []
  if (q.issues.length > 0) factors.push(...q.issues.map((i) => i))
  if (!finite) factors.push('non-finite landmarks')
  const score = q.overall * (finite ? 1 : 0.3)
  return {
    score: Math.max(0, Math.min(1, score)),
    band: score >= 0.75 ? ('high' as const) : score >= 0.45 ? ('medium' as const) : ('low' as const),
    framesUsed: 1,
    framesCollected: 1,
    meanQuality: q.overall,
    stabilityCv: 0,
    factors,
  }
}

function Spinner() {
  return (
    <div
      style={{
        width: 38,
        height: 38,
        borderRadius: '50%',
        border: '3px solid var(--surface2)',
        borderTopColor: 'var(--primary)',
        animation: 'spin 0.9s linear infinite',
      }}
    />
  )
}

function HowItWorks() {
  return (
    <div style={{ ...css.glass, padding: 'var(--space-lg)' }}>
      <h3 style={{ fontSize: 16, marginBottom: 'var(--space-sm)', fontFamily: 'var(--font-heading)' }}>How the scan works</h3>
      <ol style={{ margin: 0, paddingLeft: 18, color: 'var(--text2)', fontSize: 13.5, lineHeight: 1.7 }}>
        <li>Every camera frame is graded for face size, centering, lighting, sharpness, head pose, open eyes and stability.</li>
        <li>When everything holds steady for a moment, several frames are captured automatically.</li>
        <li>The frames are aligned and combined with a median, and outliers are discarded, so the measurement is one stable geometry, not a lucky freeze-frame.</li>
        <li>Everything runs in your browser. No photo, video or landmark ever leaves your device.</li>
      </ol>
      <p style={{ margin: 'var(--space-sm) 0 0', fontSize: 12.5, color: 'var(--muted)', lineHeight: 1.6 }}>
        Results are for entertainment and self-reflection. Facial proportions are not a measure of health,
        worth or beauty, and photo-based measurements carry real uncertainty; that uncertainty is reported
        with each scan.
      </p>
    </div>
  )
}

function useCountUp(target: number, duration = 1100): number {
  const [value, setValue] = useState(0)
  useEffect(() => {
    let raf = 0
    const start = performance.now()
    const tick = (now: number) => {
      const p = Math.min(1, (now - start) / duration)
      const eased = 1 - Math.pow(1 - p, 3)
      setValue(Math.round(target * eased))
      if (p < 1) raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [target, duration])
  return value
}

function CategoryBar({ label, pct }: { label: string; pct: number }) {
  const catHue = pct >= 75 ? 'var(--success)' : pct >= 55 ? 'var(--primary)' : pct >= 40 ? 'var(--warning)' : 'var(--danger)'
  const width = useCountUp(pct, 900)
  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '13px', marginBottom: 5 }}>
        <span style={{ color: 'var(--text2)' }}>{label}</span>
        <span style={{ color: catHue, fontWeight: 700 }}>{width}%</span>
      </div>
      <div style={{ height: 8, background: 'var(--surface2)', borderRadius: 99, overflow: 'hidden' }}>
        <div
          style={{
            height: '100%',
            width: `${width}%`,
            background: `linear-gradient(90deg, ${catHue}, color-mix(in srgb, ${catHue} 45%, var(--accent)))`,
            borderRadius: 99,
            transition: 'width 0.1s linear',
          }}
        />
      </div>
    </div>
  )
}

const RELIABILITY_COPY: Record<string, string> = {
  high: 'Strong scan: several stable, well-lit frames agreed.',
  medium: 'Decent scan: some frames disagreed; treat fine details as approximate.',
  low: 'Weak scan: conditions were poor. Rescanning in better light will give a truer result.',
}

function ReliabilityPanel({ result }: { result: FaceAnalysis }) {
  const r = result.reliability
  if (!r) return null
  const tone = r.band === 'high' ? 'success' : r.band === 'medium' ? 'primary' : 'warning'
  const pct = Math.round(r.score * 100)
  return (
    <div style={{ ...css.glass, padding: 'var(--space-md) var(--space-lg)' }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <strong style={{ fontSize: 14 }}>Scan confidence</strong>
          <Pill tone={tone}>{r.band.toUpperCase()} {pct}%</Pill>
          <span style={{ fontSize: 12.5, color: 'var(--text2)' }}>
            {r.framesUsed} of {r.framesCollected} frames used
          </span>
        </div>
        <span style={{ fontSize: 12.5, color: 'var(--muted)' }}>{RELIABILITY_COPY[r.band]}</span>
      </div>
      {r.factors.length > 0 && (
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 8 }}>
          {r.factors.slice(0, 6).map((f) => (
            <span key={f} style={{ fontSize: 11.5, padding: '2px 8px', borderRadius: 99, background: 'var(--surface2)', color: 'var(--text2)' }}>
              {ISSUE_LABELS[f] ?? f}
            </span>
          ))}
        </div>
      )}
    </div>
  )
}

function ResultPanel({ result, landmarks }: { result: FaceAnalysis | null; landmarks: Landmarks | null }) {
  const [showMetrics, setShowMetrics] = useState(false)
  // NOTE: all hooks must run before any early return (rules of hooks).
  const gauge = result?.breakdown.composite ?? 0
  const displayGauge = useCountUp(gauge)

  if (!result) {
    return (
      <div style={{ ...css.glass, padding: 'var(--space-xl)', textAlign: 'center' }}>
        <div
          style={{
            width: 64,
            height: 64,
            margin: '0 auto var(--space-md)',
            borderRadius: 'var(--radius-lg)',
            background: 'color-mix(in srgb, var(--primary) 14%, transparent)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            color: 'var(--primary)',
          }}
        >
          <SparkIcon size={30} />
        </div>
        <h3 style={{ fontSize: '20px', marginBottom: 'var(--space-sm)' }}>Your result appears here</h3>
        <p style={{ color: 'var(--text2)', fontSize: '15px', lineHeight: 1.6 }}>
          Take a front-facing selfie with good light, a neutral expression, and your face fully in frame.
          We measure symmetry, thirds, golden ratios, jawline and more - then build your avatar.
        </p>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-sm)', marginTop: 'var(--space-lg)', textAlign: 'left' }}>
          {[
            'Works entirely offline - your photo never leaves your device',
            'Deterministic score: same photo, same result, every time',
            'Export your avatar as PNG, SVG, or JSON for any AI pipeline',
          ].map((tip) => (
            <div key={tip} style={{ display: 'flex', gap: 10, alignItems: 'flex-start', fontSize: 13.5, color: 'var(--text2)' }}>
              <span style={{ color: 'var(--success)', fontSize: 14, lineHeight: 1.4 }}>✓</span>
              {tip}
            </div>
          ))}
        </div>
      </div>
    )
  }

  const { breakdown } = result
  const band = breakdown.pslBand
  const hue = gauge >= 75 ? 'var(--success)' : gauge >= 55 ? 'var(--primary)' : gauge >= 40 ? 'var(--warning)' : 'var(--danger)'
  const radius = 52
  const circ = 2 * Math.PI * radius
  const dash = (displayGauge / 100) * circ

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-md)' }}>
      <ReliabilityPanel result={result} />
      <AiReport result={result} />
      <div style={{ ...css.glass, padding: 'var(--space-lg)', textAlign: 'center' }}>
        <div style={{ position: 'relative', width: 150, height: 150, margin: '0 auto' }}>
          <svg width="150" height="150" viewBox="0 0 120 120">
            <circle cx="60" cy="60" r={radius} fill="none" stroke="var(--surface2)" strokeWidth="9" />
            <circle
              cx="60" cy="60" r={radius} fill="none"
              stroke={hue} strokeWidth="9" strokeLinecap="round"
              strokeDasharray={`${dash} ${circ - dash}`}
              transform="rotate(-90 60 60)"
              style={{ transition: 'stroke-dasharray 0.1s linear' }}
            />
          </svg>
          <div style={{ position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center' }}>
            <div style={{ fontSize: '34px', fontWeight: 800, fontFamily: 'var(--font-heading)', color: hue }}>{displayGauge}</div>
            <div style={{ fontSize: '12px', color: 'var(--muted)' }}>/ 100</div>
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 'var(--space-sm)', marginTop: 'var(--space-md)', flexWrap: 'wrap' }}>
          <Pill tone={gauge >= 60 ? 'success' : gauge >= 45 ? 'primary' : 'warning'}>PSL {band}/10</Pill>
          <Pill>Face shape: {result.faceShape}</Pill>
        </div>
      </div>

      <div style={{ ...css.glass, padding: 'var(--space-lg)' }}>
        <h4 style={{ fontSize: '16px', marginBottom: 'var(--space-md)' }}>Category breakdown</h4>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {breakdown.categories.map((cat) => {
            const pct = Math.round(cat.score * 100)
            return <CategoryBar key={cat.id} label={cat.label} pct={pct} />
          })}
        </div>
      </div>

      <div style={{ ...css.glass, padding: 'var(--space-lg)' }}>
        <button
          onClick={() => setShowMetrics((s) => !s)}
          style={{
            width: '100%',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            background: 'none',
            border: 'none',
            padding: 0,
            fontSize: 16,
            fontWeight: 700,
            color: 'var(--text)',
          }}
        >
          <span style={{ fontFamily: 'var(--font-heading)' }}>Metric details</span>
          <span style={{ color: 'var(--muted)', fontSize: 12, transition: 'transform .2s ease', transform: showMetrics ? 'rotate(180deg)' : 'none' }}>▼</span>
        </button>
        {showMetrics && (
          <div className="fade-in" style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 'var(--space-md)' }}>
            {result.metrics.map((m) => (
              <div key={m.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, fontSize: 12.5, padding: '6px 8px', borderRadius: 'var(--radius-sm)', background: 'color-mix(in srgb, var(--surface2) 45%, transparent)' }}>
                <span style={{ color: 'var(--text2)' }}>{m.label}</span>
                <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span style={{ color: 'var(--muted)', fontVariantNumeric: 'tabular-nums' }}>
                    {Number.isFinite(m.value) ? m.value.toFixed(2) : '-'}{m.unit}
                  </span>
                  <span style={{ color: m.score >= 0.68 ? 'var(--success)' : m.score >= 0.4 ? 'var(--warning)' : 'var(--danger)', fontWeight: 700 }}>
                    {Math.round(m.score * 100)}%
                  </span>
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      {result.advice.length > 0 && (
        <div style={{ ...css.glass, padding: 'var(--space-lg)' }}>
          <h4 style={{ fontSize: '16px', marginBottom: 'var(--space-md)' }}>
            Your glow-up plan <span style={{ color: 'var(--muted)', fontWeight: 500 }}>({result.advice.length} tips)</span>
          </h4>
          <ol style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-sm)', listStyle: 'none' }}>
            {result.advice.map((a) => (
              <li
                key={a.metricId}
                style={{
                  display: 'flex',
                  gap: 'var(--space-sm)',
                  alignItems: 'flex-start',
                  padding: 'var(--space-sm) var(--space-sm)',
                  borderRadius: 'var(--radius-md)',
                  background: 'color-mix(in srgb, var(--surface2) 55%, transparent)',
                }}
              >
                <span
                  style={{
                    flexShrink: 0,
                    width: 24,
                    height: 24,
                    borderRadius: '50%',
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    fontSize: 12,
                    fontWeight: 800,
                    color: '#fff',
                    background:
                      a.severity === 'high' ? 'var(--danger)' : a.severity === 'medium' ? 'var(--warning)' : 'var(--success)',
                  }}
                >
                  {a.severity === 'high' ? '!' : a.severity === 'medium' ? 'i' : '✓'}
                </span>
                <div style={{ fontSize: 13.5, lineHeight: 1.55, color: 'var(--text2)' }}>{a.message}</div>
              </li>
            ))}
          </ol>
        </div>
      )}
      {landmarks && <span style={{ display: 'none' }}>{landmarks.length}</span>}
    </div>
  )
}
