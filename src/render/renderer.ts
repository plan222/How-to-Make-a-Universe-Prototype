import { BLUR_FS, BRIGHT_FS, FINAL_FS, GRID_FS, QUAD_VS, TILE_FS, TILE_VS, WIRE_FS, WIRE_VS } from './shaders';
import type { RGB } from './colors';

export interface Tile {
  x: number; y: number; scale: number; icon: number; color: RGB; act: number;
  selected?: number; progress?: number;
  /** 클릭 가속 남은 비율 (0 이면 없음) */
  surge?: number; kind: 0 | 1 | 2 | 3; phase?: number;
  /** 구역 썸네일의 채움: 1 조금 · 2 절반 · 3 가득 */
  fill?: number;
  /** 여섯 변 포트 (0 없음 1 입력 2 출력). 평소에는 그리지 않는다 */
  ports?: number[]; blocked?: number; dim?: number; old?: number; alpha?: number;
}
export interface Seg { ax: number; ay: number; bx: number; by: number; color: RGB; start: number; width: number; flow: number; alpha: number; dashed: number }
export interface Scene {
  /** 판 가로 · 세로 칸 수 (h 가 없으면 정사각) */
  size: number; h?: number; /** 육각 판의 반지름 (없으면 직사각 판) */ hex?: number; /** 위아래가 평평한 육각 판의 크기 k */ flat?: number; margin: number; time: number; grid: boolean;
  /** 판(격자 · 테두리)이 드러난 정도 0 ~ 1. 없으면 1 */
  gridFade?: number;
  /** 구역 격자 화면 */
  zone?: boolean;
  hover: { x: number; y: number } | null;
  tiles: Tile[]; wires: Seg[]; items: Tile[];
  /** 선 — 장치 밑, 칸 사이 틈에 그린다 (PRD 5.4) */
  pipes?: Seg[];
}
interface Target { tex: WebGLTexture; fbo: WebGLFramebuffer; w: number; h: number }

const TILE_F = 24, WIRE_F = 12;

export class Renderer {
  private gl: WebGL2RenderingContext;
  private progs: Record<'tile' | 'wire' | 'grid' | 'bright' | 'blur' | 'final', WebGLProgram>;
  private uni = new Map<WebGLProgram, Record<string, WebGLUniformLocation | null>>();
  private quad: WebGLBuffer;
  private inst: WebGLBuffer;
  private vao: Record<'tile' | 'wire' | 'quad', WebGLVertexArrayObject>;
  private scene!: Target;
  private small!: [Target, Target];
  private float: boolean;

  constructor(readonly canvas: HTMLCanvasElement) {
    const gl = canvas.getContext('webgl2', { premultipliedAlpha: true, antialias: false, alpha: true });
    if (!gl) throw new Error('이 브라우저는 WebGL2 를 지원하지 않습니다');
    this.gl = gl;
    this.float = !!gl.getExtension('EXT_color_buffer_float');
    const mk = (vs: string, fs: string) => this.program(vs, fs);
    this.progs = { tile: mk(TILE_VS, TILE_FS), wire: mk(WIRE_VS, WIRE_FS), grid: mk(QUAD_VS, GRID_FS), bright: mk(QUAD_VS, BRIGHT_FS), blur: mk(QUAD_VS, BLUR_FS), final: mk(QUAD_VS, FINAL_FS) };
    this.quad = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quad);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    this.inst = gl.createBuffer()!;
    this.vao = { tile: this.layout(TILE_F), wire: this.layout(WIRE_F), quad: this.layout(0) };
  }
  private program(vs: string, fs: string): WebGLProgram {
    const gl = this.gl, p = gl.createProgram()!;
    for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]] as const) {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(gl.getShaderInfoLog(s) ?? '셰이더 오류');
      gl.attachShader(p, s);
    }
    gl.linkProgram(p);
    this.uni.set(p, {});
    return p;
  }
  private u(p: WebGLProgram, name: string) {
    const m = this.uni.get(p)!;
    return name in m ? m[name] : (m[name] = this.gl.getUniformLocation(p, name));
  }
  /** 인스턴스 값은 vec4 묶음으로 이어진다 */
  private layout(floats: number): WebGLVertexArrayObject {
    const gl = this.gl, v = gl.createVertexArray()!;
    gl.bindVertexArray(v);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quad);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.inst);
    for (let i = 0; i < floats / 4; i++) {
      gl.enableVertexAttribArray(i + 1);
      gl.vertexAttribPointer(i + 1, 4, gl.FLOAT, false, floats * 4, i * 16);
      gl.vertexAttribDivisor(i + 1, 1);
    }
    gl.bindVertexArray(null);
    return v;
  }
  private target(w: number, h: number): Target {
    const gl = this.gl, tex = gl.createTexture()!, fbo = gl.createFramebuffer()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    if (this.float) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null);
    else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    return { tex, fbo, w, h };
  }
  private free(t?: Target) { if (t) { this.gl.deleteTexture(t.tex); this.gl.deleteFramebuffer(t.fbo); } }

  resize(w: number, h: number) {
    if (this.scene && this.scene.w === w && this.scene.h === h) return;
    this.canvas.width = w; this.canvas.height = h;
    this.free(this.scene); this.small?.forEach((t) => this.free(t));
    const q = (x: number) => Math.max(1, Math.round(x / 4));
    this.scene = this.target(w, h);
    this.small = [this.target(q(w), q(h)), this.target(q(w), q(h))];
  }
  dispose() { this.gl.getExtension('WEBGL_lose_context')?.loseContext(); }

  private instances(vao: WebGLVertexArrayObject, data: Float32Array, n: number) {
    const gl = this.gl;
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.inst);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, n);
  }
  private tiles(list: Tile[]) {
    if (!list.length) return;
    const d = new Float32Array(list.length * TILE_F);
    list.forEach((t, i) => d.set([
      t.x, t.y, t.scale, t.icon, ...t.color, t.act, t.selected ?? 0, t.progress ?? 0, t.kind, t.phase ?? 0,
      ...(t.ports ?? [0, 0, 0, 0]).slice(0, 4), t.blocked ?? 0, t.dim ?? 0, t.old ?? 0, t.alpha ?? 1, t.surge ?? 0, t.fill ?? 0, t.ports?.[4] ?? 0, t.ports?.[5] ?? 0,
    ], i * TILE_F));
    this.gl.useProgram(this.progs.tile);
    this.instances(this.vao.tile, d, list.length);
  }
  private pass(p: WebGLProgram, to: Target | null, tex: WebGLTexture) {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, to?.fbo ?? null);
    gl.viewport(0, 0, to?.w ?? this.canvas.width, to?.h ?? this.canvas.height);
    gl.useProgram(p);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.bindVertexArray(this.vao.quad);
  }

  draw(s: Scene) {
    const gl = this.gl, view = s.size + s.margin * 2, viewH = (s.h ?? s.size) + s.margin * 2, { tile, wire, grid, bright, blur, final } = this.progs;
    if (gl.isContextLost()) return;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.scene.fbo);
    gl.viewport(0, 0, this.scene.w, this.scene.h);
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    for (const p of [tile, wire, grid]) { gl.useProgram(p); gl.uniform2f(this.u(p, 'uView'), view, viewH); gl.uniform1f(this.u(p, 'uTime'), s.time % 3600); }
    if (s.grid && (s.gridFade ?? 1) > 0) {
      gl.useProgram(grid);
      gl.uniform1f(this.u(grid, 'uFade'), s.gridFade ?? 1);
      gl.uniform2f(this.u(grid, 'uSize'), s.size, s.h ?? s.size); gl.uniform1f(this.u(grid, 'uMargin'), s.margin); gl.uniform1f(this.u(grid, 'uZone'), s.zone ? 1 : 0); gl.uniform1f(this.u(grid, 'uHex'), s.hex ?? -1); gl.uniform1f(this.u(grid, 'uFlat'), s.flat ?? -1);
      gl.uniform4f(this.u(grid, 'uHover'), s.hover?.x ?? 0, s.hover?.y ?? 0, s.hover ? 1 : 0, 0);
      gl.bindVertexArray(this.vao.quad); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
    const segs = (list: Seg[]) => {
      if (!list.length) return;
      const d = new Float32Array(list.length * WIRE_F);
      list.forEach((w, i) => d.set([w.ax, w.ay, w.bx, w.by, ...w.color, w.start, w.width, w.flow, w.alpha, w.dashed], i * WIRE_F));
      gl.useProgram(wire);
      this.instances(this.vao.wire, d, list.length);
    };
    segs(s.pipes ?? []);
    this.tiles(s.tiles);
    segs(s.wires);
    this.tiles(s.items);

    gl.disable(gl.BLEND);
    this.pass(bright, this.small[0], this.scene.tex); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    for (let i = 0; i < 4; i++) {
      const [from, to] = i % 2 ? [this.small[1], this.small[0]] : [this.small[0], this.small[1]];
      this.pass(blur, to, from.tex);
      const k = i < 2 ? 1 : 2;
      gl.uniform2f(this.u(blur, 'uStep'), i % 2 ? 0 : k / from.w, i % 2 ? k / from.h : 0);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
    this.pass(final, null, this.scene.tex);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.small[0].tex);
    gl.uniform1i(this.u(final, 'uTex'), 0); gl.uniform1i(this.u(final, 'uBloom'), 1);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindVertexArray(null);
  }
}
