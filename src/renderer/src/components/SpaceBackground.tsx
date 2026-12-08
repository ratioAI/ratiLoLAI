import { useEffect, useRef } from 'react'
import type { Settings } from '@shared/types'
import { useIdleRef } from '@/lib/useIdle'
import { freshCanvas, gpuName, isSoftwareGpu } from '@/lib/glCanvas'
import { SPACE_LIB, quadProgram } from './spaceGlsl'

/*
 * Deep space behind every page except the Games pages (those show the night sky of the current
 * planet, see CosmosBackground). Same universe, but seen from out in the void: three layers of
 * stars, a faint band of the home galaxy with dust lanes, and a few far galaxies. It is kept very
 * dark and almost colourless so panels and text on top never fight with it. The only motion is a
 * slow drift of the star field (one screen width takes several minutes).
 */
const FRAG = `${SPACE_LIB}
uniform vec2 u_res;
uniform float u_time;
uniform float u_seed;

void main(){
  vec2 p = (gl_FragCoord.xy - 0.5 * u_res) / u_res.y;     // centred, y in [-0.5, 0.5]
  g_seed = u_seed;
  float t = u_time;
  vec2 drift = vec2(t * 0.0016, t * 0.0005);

  // faint galactic band across the sky, angle and position from the seed
  float ang = mix(-0.55, 0.55, h11(u_seed + 3.0));
  vec2 b = rot(ang) * (p - vec2(0.0, mix(-0.15, 0.15, h11(u_seed + 4.0))));
  vec2 bq = b + drift * 0.6;
  float band = exp(-pow(b.y / 0.17, 2.0));
  float clouds = fbm(bq * vec2(3.0, 7.0) + u_seed);
  float dust = smoothstep(0.45, 0.75, fbm(bq * vec2(4.5, 11.0) + u_seed * 1.7));
  vec3 bandCol = mix(vec3(0.55, 0.58, 0.75), neb(h11(u_seed + 5.0)), 0.25);
  vec3 col = bandCol * band * (0.10 + 0.16 * clouds) * (1.0 - 0.75 * dust);

  // stars: more of them inside the band, a slower layer behind for depth
  vec2 s = p + drift;
  col += stars(s, t) * (0.38 + 0.45 * band);
  col += starLayer(p + drift * 0.4, 220.0, 0.78, t, 4.0) * 0.22;

  // two or three far galaxies, small and dim
  for (int i = 0; i < 3; i++) {
    float fi = float(i);
    if (h11(u_seed + 40.0 + fi) < 0.35) continue;
    vec2 c = vec2(mix(-0.85, 0.85, h11(u_seed + 41.0 + fi * 3.1)), mix(-0.42, 0.42, h11(u_seed + 42.0 + fi * 2.3)));
    float size = mix(0.018, 0.04, h11(u_seed + 43.0 + fi));
    col += farGalaxy(p + drift * 0.8, c, size, h11(u_seed + 44.0 + fi) * 6.283, mix(0.35, 0.9, h11(u_seed + 45.0 + fi)), u_seed + fi) * 0.55;
  }

  col = 1.0 - exp(-col * 1.2);                                  // soft tone mapping
  col *= 0.72 + 0.28 * smoothstep(1.15, 0.25, length(p));       // vignette
  col += vec3(0.010, 0.012, 0.024);                             // never pure black
  gl_FragColor = vec4(col, 1.0);
}`

/** Frame rate per mode. `static` draws a single frame, `calm` is used while a game is running. */
const FPS = { animated: 20, calm: 8, static: 0 } as const

/** Full-window deep-space background. Pauses while hidden and respects "reduce motion". */
export function SpaceBackground({ seed, mode, inGame }: { seed: number; mode: Settings['ui']['background']; inGame: boolean }) {
  const hostRef = useRef<HTMLDivElement>(null)
  const reducedMotion = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
  const effectiveMode: keyof typeof FPS = reducedMotion ? 'static' : inGame && mode === 'animated' ? 'calm' : mode
  const idleRef = useIdleRef(inGame)
  const seedRef = useRef(seed)
  const redrawRef = useRef<(() => void) | null>(null)
  seedRef.current = seed

  // redraw immediately on a new seed, otherwise a static sky would never update
  useEffect(() => redrawRef.current?.(), [seed])

  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    const canvas = freshCanvas(host, 'block h-full w-full')
    const gl = canvas.getContext('webgl', { antialias: false, alpha: false, powerPreference: 'low-power' })
    const program = gl && quadProgram(gl, FRAG)
    if (!gl || !program) return () => canvas.remove()
    const uRes = gl.getUniformLocation(program, 'u_res')
    const uTime = gl.getUniformLocation(program, 'u_time')
    const uSeed = gl.getUniformLocation(program, 'u_seed')

    // half the device resolution: cheap, and the stars still look sharp
    const SCALE = Math.min(1, (window.devicePixelRatio || 1) * 0.5)
    const resize = () => {
      canvas.width = Math.max(64, Math.round(canvas.clientWidth * SCALE))
      canvas.height = Math.max(64, Math.round(canvas.clientHeight * SCALE))
      gl.viewport(0, 0, canvas.width, canvas.height)
    }
    const startTime = performance.now()
    const draw = (now: number) => {
      gl.uniform2f(uRes, canvas.width, canvas.height)
      gl.uniform1f(uTime, (now - startTime) / 1000)
      gl.uniform1f(uSeed, seedRef.current)
      gl.drawArrays(gl.TRIANGLES, 0, 6)
    }
    resize()
    // without a GPU (software rendering) a still picture, the animation would eat the CPU
    const fps = isSoftwareGpu(gpuName(gl)) ? 0 : FPS[effectiveMode]
    let rafId = 0
    let lastDraw = 0
    const loop = (now: number) => {
      rafId = requestAnimationFrame(loop)
      // 2 ms slack so rAF jitter doesn't make us skip every other frame
      if (now - lastDraw < 1000 / fps - 2) return
      if (idleRef.current && lastDraw) return // hidden or behind the game: keep the last frame
      lastDraw = now
      draw(now)
    }
    const onResize = () => {
      resize()
      draw(performance.now())
    }
    redrawRef.current = () => draw(performance.now())
    window.addEventListener('resize', onResize)
    if (fps) rafId = requestAnimationFrame(loop)
    else draw(performance.now())
    return () => {
      cancelAnimationFrame(rafId)
      redrawRef.current = null
      window.removeEventListener('resize', onResize)
      gl.getExtension('WEBGL_lose_context')?.loseContext()
      canvas.remove()
    }
  }, [effectiveMode, idleRef])

  // the effect puts a new canvas in here for every mode (see freshCanvas)
  return <div ref={hostRef} aria-hidden className="pointer-events-none fixed inset-0 -z-10 h-full w-full" />
}
