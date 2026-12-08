/*
 * Draws the film in front of the month recap (shared/recapIntro.ts has its timeline): the black
 * hole we fly towards and fall into, and the tesseract behind its horizon.
 *
 * Two full-screen programs on one canvas. They never have to blend: the film goes through black
 * between them (the inside of the horizon).
 *
 * The black hole follows every pixel's light ray around the hole, like the one of the slingshot
 * flight (flightGl.ts), with a sky of its own instead of the universe's pictures. What that shader
 * learned the hard way applies here too: the ray loop only notes where the ray crosses the disk and
 * the disk is shaded after it, and on WebGL2 the loop starts at a uniform, so that Direct3D's
 * compiler on Windows does not unroll it (that hung the GPU for minutes).
 */
import type { IntroFrame } from '@shared/recapIntro'
import { VERT } from './spaceGlsl'
import { isWebGL2 } from './flightGl'

const NOISE = `
float lh(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float lnoise(vec2 p){
  vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(lh(i), lh(i + vec2(1.0, 0.0)), f.x), mix(lh(i + vec2(0.0, 1.0)), lh(i + vec2(1.0, 1.0)), f.x), f.y);
}
float lfbm(vec2 p){ float v = 0.0; float a = 0.5; for (int i = 0; i < 4; i++) { v += a * lnoise(p); p = mat2(1.6, 1.2, -1.2, 1.6) * p; a *= 0.5; } return v; }
mat2 lrot(float a){ float c = cos(a); float s = sin(a); return mat2(c, -s, s, c); }
`

const HOLE_LOOP = 'for (int i = 0; i < 150; i++) {'
/** The fall: all lengths are in horizon radii, the disk lies in the plane y = 0. */
const HOLE_FRAG = `
precision highp float;
uniform vec2 u_res;
uniform vec3 u_pos;       // camera, relative to the hole
uniform vec3 u_right;
uniform vec3 u_up;
uniform vec3 u_forward;
uniform vec2 u_tan;
uniform float u_time;
uniform float u_light;    // fade from black at the start, to black at the horizon
uniform float u_rIn;
uniform float u_rOut;
${NOISE}
// the sky far away: stars on the six faces of a cube around us, and a faint band of dust
vec3 skyAt(vec3 d){
  vec3 a = abs(d);
  vec2 uv; float face;
  if (a.x >= a.y && a.x >= a.z) { uv = d.yz / a.x; face = d.x > 0.0 ? 0.0 : 1.0; }
  else if (a.y >= a.z) { uv = d.xz / a.y; face = d.y > 0.0 ? 2.0 : 3.0; }
  else { uv = d.xy / a.z; face = d.z > 0.0 ? 4.0 : 5.0; }
  vec3 col = vec3(0.0);
  for (int k = 0; k < 3; k++) {
    float scale = 22.0 + 31.0 * float(k);
    vec2 g = uv * scale;
    vec2 id = floor(g) + face * 37.0 + float(k) * 113.0;
    vec2 at = fract(g) - 0.5 - (vec2(lh(id + 3.1), lh(id + 7.7)) - 0.5) * 0.7;
    float h = lh(id);
    float star = step(0.82, h) * smoothstep(0.11, 0.0, length(at)) * (0.35 + 0.65 * lh(id + 1.9));
    star *= 0.75 + 0.25 * sin(u_time * (1.0 + 3.0 * h) + h * 40.0);
    col += star * mix(vec3(0.75, 0.82, 1.0), vec3(1.0, 0.86, 0.72), lh(id + 5.3));
  }
  float band = smoothstep(0.55, 0.0, abs(d.y + 0.25 * d.x)) * lfbm(d.xz * 2.4 + d.y);
  col += band * band * vec3(0.16, 0.09, 0.24);
  return col;
}
vec4 disk(vec3 hit, float r, vec3 dir){
  vec2 p = lrot(u_time * 1.4 * pow(3.0 / r, 1.5)) * hit.xz;       // inner parts turn faster
  float n = lfbm(p * 0.9);
  float n2 = lfbm(p * 2.6 + 3.0) * 0.6 + lfbm(vec2(r * 4.0, 0.0) + p * 0.35) * 0.4;
  float lanes = 0.78 + 0.22 * sin(r * 3.1 + n * 6.0);
  float heat = pow(u_rIn / r, 2.2) * (1.0 - sqrt(u_rIn / r)) * 20.0;
  vec3 col = mix(vec3(1.0, 0.5, 0.18), vec3(1.0, 0.93, 0.8), smoothstep(10.0, 3.5, r));
  vec3 orbit = normalize(vec3(-hit.z, 0.0, hit.x));
  float beta = sqrt(0.5 / r);
  float dop = sqrt(1.0 - beta * beta) / (1.0 - beta * dot(orbit, -normalize(dir)));
  col *= mix(vec3(1.0, 0.85, 0.7), vec3(0.85, 0.95, 1.15), smoothstep(0.9, 1.4, dop));
  float light = heat * (0.45 + 0.75 * n2) * lanes * mix(1.0, pow(dop, 3.0), 0.65) * sqrt(max(0.0, 1.0 - 1.0 / r));
  float a = 0.92 * smoothstep(u_rIn, u_rIn + 0.6, r) * smoothstep(u_rOut, u_rOut - 5.0, r) * (0.55 + 0.45 * n);
  return vec4(col * light * 2.2, a);
}
void addDisk(vec4 hit, vec3 dir, inout vec3 col, inout float trans){
  vec4 e = disk(hit.xyz, hit.w, dir);
  col += trans * e.rgb * e.a;
  trans *= 1.0 - e.a;
}
void main(){
  vec2 ndc = gl_FragCoord.xy / u_res * 2.0 - 1.0;
  vec3 v = normalize(u_forward + ndc.x * u_tan.x * u_right + ndc.y * u_tan.y * u_up);
  vec3 x = u_pos;
  vec3 hv = cross(x, v);
  float h2 = dot(hv, hv);
  vec3 col = vec3(0.0);
  float trans = 1.0;
  bool captured = dot(x, x) < 1.0;
  vec4 hit0 = vec4(0.0); vec4 hit1 = vec4(0.0); vec4 hit2 = vec4(0.0);
  vec3 dir0 = vec3(0.0); vec3 dir1 = vec3(0.0); vec3 dir2 = vec3(0.0);
  int hits = 0;
  if (!captured) {
    ${HOLE_LOOP}
      float r2 = dot(x, x);
      float r = sqrt(r2);
      float dt = clamp(0.09 * r, 0.02, 3.0);
      vec3 vn = v - 1.5 * h2 * x / (r2 * r2 * r) * dt;
      vec3 xn = x + vn * dt;
      if (x.y * xn.y <= 0.0) {
        float f = x.y / (x.y - xn.y + 1e-9);
        vec3 hit = mix(x, xn, f);
        float rh = length(hit.xz);
        if (rh > u_rIn && rh < u_rOut) {
          if (hits == 0) { hit0 = vec4(hit, rh); dir0 = vn; }
          else if (hits == 1) { hit1 = vec4(hit, rh); dir1 = vn; }
          else if (hits == 2) { hit2 = vec4(hit, rh); dir2 = vn; }
          hits++;
        }
      }
      x = xn;
      v = vn;
      if (dot(x, x) < 1.0) { captured = true; break; }
      if (dot(x, x) > 3600.0 && dot(x, v) > 0.0) break;
      if (i == 149) captured = true;                               // still circling the photon sphere
    }
    if (hits > 0) addDisk(hit0, dir0, col, trans);
    if (hits > 1) addDisk(hit1, dir1, col, trans);
    if (hits > 2) addDisk(hit2, dir2, col, trans);
  }
  vec3 bg = captured ? vec3(0.0) : skyAt(normalize(v));
  col = 1.0 - exp(-col * 1.1);
  col += trans * bg;
  // a little vignette, and the dark that takes the picture at the horizon
  vec2 q = gl_FragCoord.xy / u_res - 0.5;
  col *= (1.0 - 0.55 * dot(q, q)) * u_light;
  gl_FragColor = vec4(col, 1.0);
}`

const HOLE_FRAG_300 = es300(
  HOLE_FRAG.replace(HOLE_LOOP, 'for (int i = u_zero; i < 150; i++) {').replace(
    'uniform float u_rOut;',
    'uniform float u_rOut;\nuniform int u_zero;'
  )
)
if (!HOLE_FRAG.includes(HOLE_LOOP)) throw new Error('recapIntroGl: the ray loop changed, update HOLE_LOOP')

/**
 * The tesseract: we drift down a shaft whose walls, floors and ceilings are made of glowing
 * strands, box inside box, all running towards the light at the far end. Every pixel looks along
 * its ray at five walls to the side and five floors (or ceilings); each is a flat sheet of strands,
 * so nothing is marched and it is cheap enough to stay on screen behind the moments.
 */
const TESSERACT_FRAG = `
precision highp float;
uniform vec2 u_res;
uniform float u_time;
uniform float u_travel;   // how far we have come down the shaft
uniform float u_slide;    // the open moment: the shaft rolls a little while it changes
uniform float u_alpha;
${NOISE}
// one sheet of strands. q.x runs across the strands, q.y along them (into the picture); t is how
// far away this spot is, id tells the sheets apart
vec3 sheet(vec2 q, float t, float id){
  const float gap = 0.17;
  float a = q.x / gap;
  float strand = floor(a + 0.5);
  float off = abs(a - strand) * gap;
  float w = 0.0034 * t;                                   // the same width on screen at any distance
  float h = lh(vec2(strand, id));
  // strands are not unbroken: they come in lengths, some brighter, a few breathing
  float lengths = smoothstep(0.28, 0.42, lnoise(vec2(q.y * 0.55 + h * 31.0, strand * 1.7 + id)));
  float line = smoothstep(w, 0.0, off) * (0.22 + 0.78 * h) * (0.25 + 0.75 * lengths);
  float glow = smoothstep(w * 7.0, 0.0, off) * 0.13 * h * lengths;
  float b = q.y / 1.1;
  float rib = smoothstep(w * 1.3, 0.0, abs(b - floor(b + 0.5)) * 1.1) * 0.62;
  float pulse = 0.85 + 0.15 * sin(u_time * (0.5 + h) + h * 40.0);
  float fade = smoothstep(0.25, 0.9, t) * exp(-t * 0.2);
  vec3 tint = mix(vec3(1.0, 0.70, 0.34), vec3(0.74, 0.50, 1.0), step(0.78, h));
  tint = mix(tint, vec3(0.45, 0.85, 1.0), step(0.95, h));
  return ((line + glow) * pulse * tint + rib * vec3(1.0, 0.74, 0.42)) * fade;
}
void main(){
  vec2 p = (gl_FragCoord.xy - 0.5 * u_res) / u_res.y;
  p = lrot(0.05 * sin(u_time * 0.21) + 0.11 * sin(u_slide * 3.14159265)) * p;
  vec3 col = vec3(0.0);
  float sideId = p.x < 0.0 ? 0.0 : 10.0;
  float floorId = p.y < 0.0 ? 40.0 : 50.0;
  float ax = max(abs(p.x), 1e-3);
  float ay = max(abs(p.y), 1e-3);
  for (int k = 0; k < 5; k++) {
    float fk = float(k);
    float t = (0.62 + fk * 0.85) / ax;                    // where the ray meets this wall
    col += sheet(vec2(p.y * t, t + u_travel), t, sideId + fk);
    float t2 = (0.44 + fk * 0.66) / ay;                   // … and this floor or ceiling
    col += sheet(vec2(p.x * t2, t2 + u_travel), t2, floorId + fk);
  }
  // the light at the far end
  col += vec3(1.0, 0.82, 0.6) * (0.22 * exp(-dot(p, p) * 26.0) + 0.07 * exp(-dot(p, p) * 3.0));
  col = 1.0 - exp(-col * 1.3);
  vec2 v = gl_FragCoord.xy / u_res - 0.5;
  col *= 1.0 - 0.9 * dot(v, v);
  gl_FragColor = vec4(col * u_alpha, 1.0);
}`

/** A fragment shader of ours as GLSL ES 3.00 (WebGL2). */
function es300(frag: string): string {
  return `#version 300 es\n${frag}`
    .replace('precision highp float;', 'precision highp float;\nout vec4 fragColor;')
    .replace(/\bgl_FragColor\b/g, 'fragColor')
}
const VERT_300 = `#version 300 es
in vec2 p;
void main(){ gl_Position = vec4(p, 0.0, 1.0); }`

type Vec3 = [number, number, number]
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const normalize = (a: Vec3): Vec3 => {
  const length = Math.hypot(a[0], a[1], a[2]) || 1
  return [a[0] / length, a[1] / length, a[2] / length]
}

/** Inner and outer edge of the disk, in horizon radii. */
const DISK_IN = 2.6
const DISK_OUT = 15
/** Half the vertical field of view, as its tangent. */
const TAN_Y = 0.52

interface Program {
  program: WebGLProgram
  uniforms: Map<string, WebGLUniformLocation | null>
}

/** Camera position and axes for a frame of the film: we look at the hole, a little past it at first. */
export function introCamera(frame: IntroFrame, time: number): { pos: Vec3; right: Vec3; up: Vec3; forward: Vec3 } {
  const { radius, elevation, azimuth } = frame
  const pos: Vec3 = [
    radius * Math.cos(elevation) * Math.cos(azimuth),
    radius * Math.sin(elevation),
    radius * Math.cos(elevation) * Math.sin(azimuth)
  ]
  // the point we look at: beside the hole at the start, the hole itself when we fall
  const side = normalize(cross([0, 1, 0], pos))
  const aim: Vec3 = [side[0] * radius * 0.22 * frame.offset, 0, side[2] * radius * 0.22 * frame.offset]
  let forward = normalize(sub(aim, pos))
  let right = normalize(cross(forward, [0, 1, 0]))
  let up = cross(right, forward)
  if (frame.shake > 0) {
    const amount = frame.shake * 0.012
    const yaw = amount * (Math.sin(time * 23.1) + 0.6 * Math.sin(time * 41.7 + 1.3))
    const pitch = amount * (Math.sin(time * 19.3 + 0.7) + 0.6 * Math.sin(time * 37.9 + 2.1))
    forward = normalize([
      forward[0] + right[0] * yaw + up[0] * pitch,
      forward[1] + right[1] * yaw + up[1] * pitch,
      forward[2] + right[2] * yaw + up[2] * pitch
    ])
    right = normalize(cross(forward, [0, 1, 0]))
    up = cross(right, forward)
  }
  return { pos, right, up, forward }
}

export class RecapIntroRenderer {
  private constructor(
    private readonly gl: WebGLRenderingContext,
    private readonly hole: Program,
    private readonly tesseract: Program,
    private readonly buffer: WebGLBuffer
  ) {}

  /**
   * Compiles both programs without blocking the page where the driver can do that
   * (KHR_parallel_shader_compile). Resolves with null when they fail or are not done in time.
   */
  static async prepare(gl: WebGLRenderingContext, timeoutMs: number, cancelled: () => boolean): Promise<RecapIntroRenderer | null> {
    const webgl2 = isWebGL2(gl)
    const vert = webgl2 ? VERT_300 : VERT
    const build = (frag: string): WebGLProgram => {
      const compile = (type: number, source: string): WebGLShader => {
        const shader = gl.createShader(type)!
        gl.shaderSource(shader, source)
        gl.compileShader(shader)
        return shader
      }
      const program = gl.createProgram()!
      gl.attachShader(program, compile(gl.VERTEX_SHADER, vert))
      gl.attachShader(program, compile(gl.FRAGMENT_SHADER, frag))
      gl.bindAttribLocation(program, 0, 'p')
      gl.linkProgram(program)
      return program
    }
    const programs = [build(webgl2 ? HOLE_FRAG_300 : HOLE_FRAG), build(webgl2 ? es300(TESSERACT_FRAG) : TESSERACT_FRAG)]
    const parallel = gl.getExtension('KHR_parallel_shader_compile') as { COMPLETION_STATUS_KHR: number } | null
    if (parallel) {
      const started = performance.now()
      while (!programs.every((program) => gl.getProgramParameter(program, parallel.COMPLETION_STATUS_KHR))) {
        if (cancelled() || gl.isContextLost() || performance.now() - started > timeoutMs) return null
        await new Promise((resolve) => setTimeout(resolve, 60))
      }
    }
    if (cancelled() || gl.isContextLost()) return null
    for (const program of programs) {
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
        console.warn('recap intro shader:', gl.getProgramInfoLog(program))
        return null
      }
    }
    const buffer = gl.createBuffer()!
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]), gl.STATIC_DRAW)
    gl.enableVertexAttribArray(0)
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)
    const wrap = (program: WebGLProgram): Program => ({ program, uniforms: new Map() })
    return new RecapIntroRenderer(gl, wrap(programs[0]), wrap(programs[1]), buffer)
  }

  private use(target: Program): (name: string) => WebGLUniformLocation | null {
    const { gl } = this
    gl.useProgram(target.program)
    return (name) => {
      if (!target.uniforms.has(name)) target.uniforms.set(name, gl.getUniformLocation(target.program, name))
      return target.uniforms.get(name) ?? null
    }
  }

  /** One picture of the fall. `time` is the animation clock in seconds (disk, stars, shake). */
  drawHole(frame: IntroFrame, time: number, width: number, height: number): void {
    const { gl } = this
    gl.viewport(0, 0, width, height)
    const at = this.use(this.hole)
    const camera = introCamera(frame, time)
    gl.uniform2f(at('u_res'), width, height)
    gl.uniform3fv(at('u_pos'), camera.pos)
    gl.uniform3fv(at('u_right'), camera.right)
    gl.uniform3fv(at('u_up'), camera.up)
    gl.uniform3fv(at('u_forward'), camera.forward)
    gl.uniform2f(at('u_tan'), (TAN_Y * width) / height, TAN_Y)
    gl.uniform1f(at('u_time'), time % 600)
    gl.uniform1f(at('u_light'), frame.fadeIn * (1 - frame.dark))
    gl.uniform1f(at('u_rIn'), DISK_IN)
    gl.uniform1f(at('u_rOut'), DISK_OUT)
    if (isWebGL2(gl)) gl.uniform1i(at('u_zero'), 0)
    gl.drawArrays(gl.TRIANGLES, 0, 6)
  }

  /** One picture of the tesseract: `travel` is the way down its shaft, `slide` the open moment (it rolls while that changes). */
  drawTesseract(alpha: number, travel: number, slide: number, time: number, width: number, height: number): void {
    const { gl } = this
    gl.viewport(0, 0, width, height)
    const at = this.use(this.tesseract)
    gl.uniform2f(at('u_res'), width, height)
    gl.uniform1f(at('u_time'), time % 600)
    gl.uniform1f(at('u_travel'), travel % 1100) // a whole number of ribs (1.1 apart), so the wrap does not show
    gl.uniform1f(at('u_slide'), slide)
    gl.uniform1f(at('u_alpha'), alpha)
    gl.drawArrays(gl.TRIANGLES, 0, 6)
  }

  dispose(): void {
    const { gl } = this
    gl.deleteProgram(this.hole.program)
    gl.deleteProgram(this.tesseract.program)
    gl.deleteBuffer(this.buffer)
  }
}
