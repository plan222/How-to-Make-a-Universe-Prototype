// 장치 그림은 전부 거리 함수다. 텍스처가 없다 (UI U7.0). 기준 구현은 Docs/Design/preview.html.

/** 칸의 반(평평한 변까지)이 셰이더 좌표로 얼마인가. 육각 몸체는 변까지 0.8 — 칸보다 작아 둘레 틈으로 선이 다닌다 */
export const HALF_CELL = 0.95;
/** 발광이 번질 여백까지 그리는 사각형의 반폭 */
export const HALF_QUAD = 1.15;

export const TILE_VS = `#version 300 es
layout(location=0) in vec2 corner;
layout(location=1) in vec4 a0; // x y 배율 아이콘
layout(location=2) in vec4 a1; // 강조색, 가동
layout(location=3) in vec4 a2; // 선택, 진행도, 종류(0 자동 1 수동 2 낱개 3 구역), 위상
layout(location=4) in vec4 a3; // 변 0 ~ 3 포트 (0 없음 1 입력 2 출력). 평소에는 그리지 않는다
layout(location=5) in vec4 a4; // 막힘, 흐림, 구버전, 불투명도
layout(location=6) in vec4 a5; // 클릭 가속 남은 비율, 구역 채움(1 조금 2 절반 3 가득)
uniform vec2 uView;
out vec2 vP; flat out vec4 v0, v1, v2, v3, v4, v5;
void main() {
  vP = corner * ${HALF_QUAD.toFixed(2)};
  v0 = a0; v1 = a1; v2 = a2; v3 = a3; v4 = a4; v5 = a5;
  vec2 w = a0.xy + vec2(corner.x, -corner.y) * ${(HALF_QUAD / HALF_CELL / 2).toFixed(5)} * a0.z;
  vec2 c = w / uView * 2.0 - 1.0;
  gl_Position = vec4(c.x, -c.y, 0.0, 1.0);
}`;

export const TILE_FS = `#version 300 es
precision highp float;
in vec2 vP; flat in vec4 v0, v1, v2, v3, v4, v5;
uniform float uTime;
out vec4 outColor;

float sdRoundBox(vec2 p, vec2 b, float r) { vec2 q = abs(p) - b + r; return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r; }
// 거리가 일정하면(fwidth 0) 0 으로 나누지 않는다. GPU 에 따라 NaN 이 되어 사각형 전체가 칠해진다
float fillAA(float d) { return clamp(0.5 - d / max(fwidth(d), 1e-6), 0.0, 1.0); }
float sdSeg(vec2 p, vec2 a, vec2 b) { vec2 pa = p - a, ba = b - a; return length(pa - ba * clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0)); }
mat2 rot(float a) { float c = cos(a), s = sin(a); return mat2(c, -s, s, c); }
// 위아래가 평평한 육각형. r 은 변까지 거리
float sdHex(vec2 p, float r) { const vec3 k = vec3(-0.866025404, 0.5, 0.577350269); p = abs(p); p -= 2.0 * min(dot(k.xy, p), 0.0) * k.xy; p -= vec2(clamp(p.x, -k.z * r, k.z * r), r); return length(p) * sign(p.y); }
float sdRHex(vec2 p, float r, float c) { return sdHex(p, r - c) - c; }
float sdBody(vec2 p) { return sdRHex(p, 0.8, 0.1); }

vec4 sphere(vec2 p, vec2 c, float r, vec3 base) {
  vec2 q = (p - c) / r; float d = length(q);
  float cov = clamp(0.5 - (length(p - c) - r) / fwidth(p.x), 0.0, 1.0);
  vec3 n = vec3(q, sqrt(max(0.0, 1.0 - min(d * d, 1.0))));
  vec3 L = normalize(vec3(-0.5, 0.6, 0.8));
  float spec = pow(max(dot(reflect(-L, n), vec3(0, 0, 1)), 0.0), 24.0);
  return vec4(base * (0.28 + 0.95 * max(dot(n, L), 0.0)) + spec * 0.8 + base * pow(1.0 - n.z, 3.0) * 0.5, cov);
}
vec4 over(vec4 a, vec4 b) { return vec4(mix(a.rgb, b.rgb, b.a), max(a.a, b.a)); }
float ring(vec2 q, vec2 ab) { float k0 = length(q / ab), k1 = length(q / (ab * ab)); return abs(k0 * (k0 - 1.0) / max(k1, 1e-4)); }
float lineAA(float d, float w) { return clamp(0.5 - (d - w) / max(fwidth(d), 1e-6), 0.0, 1.0); }

// 아이콘은 반지름 0.3 안에 그린다. 장치와 낱개가 같은 함수를 쓴다 (UI U7.2)
vec4 icon(int id, vec2 p, vec3 c, float act, float t) {
  vec4 o = vec4(0.0);
  if (id == 1) {
    vec2 a = abs(p);
    float d = max(a.x, a.x * 0.5 + a.y * 0.866) - 0.25;
    float ang = atan(p.y, p.x);
    float face = ang > 0.5236 && ang < 2.618 ? 1.25 : (ang > -1.5708 && ang <= 0.5236 ? 0.5 : 0.82);
    float e = min(sdSeg(p, vec2(0), vec2(0, -0.29)), min(sdSeg(p, vec2(0), vec2(0.25, 0.144)), sdSeg(p, vec2(0), vec2(-0.25, 0.144))));
    o = vec4(c * face + c * 0.9 * exp(-e * 60.0) + vec3(0.25) * exp(-abs(d) * 70.0), fillAA(d));
  } else if (id == 2) {
    float g = 0.0;
    for (int i = 0; i < 3; i++) {
      vec2 q = rot(float(i) * 1.0472) * p;
      float w = t * (1.6 + 0.3 * float(i)) * act + float(i) * 2.1;
      g = max(g, lineAA(ring(q, vec2(0.29, 0.105)), 0.011));
      g = max(g, fillAA(length(q - vec2(cos(w) * 0.29, sin(w) * 0.105)) - 0.033));
    }
    o = vec4(c * 1.35, g);
    o = over(o, sphere(p, vec2(0), 0.075, mix(c, vec3(1), 0.25)));
  } else if (id == 3) {
    vec2 q = rot(t * 0.5 * act) * p * 1.05;
    o = over(o, sphere(q, vec2(0.0, 0.16), 0.11, vec3(0.62, 0.45, 1.0)));
    o = over(o, sphere(q, vec2(-0.13, 0.02), 0.13, vec3(0.25, 0.55, 1.0)));
    o = over(o, sphere(q, vec2(0.13, 0.02), 0.13, vec3(1.0, 0.62, 0.22)));
    o = over(o, sphere(q, vec2(0.0, -0.13), 0.13, vec3(1.0, 0.32, 0.36)));
  } else if (id == 4) {
    float d = sdRoundBox(p, vec2(0.27, 0.22), 0.04);
    float l = min(abs(p.y - 0.07), max(abs(p.y + 0.07) - 0.0, abs(p.x) - 0.1));
    o = vec4(mix(vec3(0.16, 0.2, 0.28), vec3(0.3, 0.37, 0.48), p.y * 2.0 + 0.5) + c * (exp(-abs(d) * 45.0) * 0.9 + lineAA(l, 0.014) * 1.1), fillAA(d));
  } else if (id == 5 || id == 6) {
    float r = length(p), dir = id == 5 ? 1.0 : -1.0;
    float s = 0.5 + 0.5 * sin(atan(p.y, p.x) * 3.0 + dir * log(r + 0.03) * 5.0 + t * 2.2 * act);
    float m = fillAA(r - 0.3);
    vec3 k = c * (0.25 + 1.4 * s * s) * smoothstep(0.0, 0.2, r);
    if (id == 6) k += mix(c, vec3(1), 0.5) * exp(-r * 13.0) * 1.6;
    o = vec4(k, m);
  } else if (id == 7) {
    float r = length(p), a = atan(p.y, p.x);
    float co = exp(-max(r - 0.17, 0.0) * 11.0) * (0.75 + 0.25 * sin(a * 8.0 + t * 1.3) * sin(a * 5.0 - t));
    o = vec4(c * co * 1.3, co);
    vec4 s = vec4(mix(vec3(1.0, 0.95, 0.75), c, smoothstep(0.0, 0.19, r)) * 1.7, fillAA(r - 0.18));
    o = over(o, s);
  } else if (id == 8) {
    float r = length(p);
    vec2 q = p * (1.0 + 1.1 * exp(-r * r * 22.0)) + 0.008 * sin(t * 1.5 * act + p.yx * 12.0);
    vec2 g = abs(fract(q / 0.15 + 0.5) - 0.5) * 0.15;
    float l = lineAA(min(g.x, g.y), 0.009);
    float m = fillAA(sdRoundBox(p, vec2(0.4), 0.1));
    o = vec4(c * (0.12 + l * 1.15), m * (0.35 + 0.65 * l));
    o = over(o, vec4(vec3(0.02, 0.035, 0.07) + c * 0.1, fillAA(r - 0.215)));
    o = over(o, vec4(c * 1.5, lineAA(abs(r - 0.215), 0.012)));
  } else if (id == 9) {
    o = sphere(p, vec2(0), 0.25, c);
  } else if (id == 10) {
    vec2 q = rot(0.5) * p; float w = t * 2.4 * max(act, 0.25);
    vec2 e = vec2(cos(w) * 0.29, sin(w) * 0.13);
    vec4 rg = vec4(vec3(0.37, 0.83, 1.0) * 1.1, lineAA(ring(q, vec2(0.29, 0.13)), 0.013));
    vec4 nu = sphere(p, vec2(0), 0.125, vec3(1.0, 0.3, 0.35));
    vec4 el = sphere(q, e, 0.062, vec3(0.65, 0.42, 1.0));
    if (e.y > 0.0) { o = over(o, rg); o = over(o, el); o = over(o, nu); } else { o = over(o, rg); o = over(o, nu); o = over(o, el); }
  } else if (id == 11) {
    float d = sdRoundBox(p, vec2(0.25), 0.07);
    o = vec4(c * (0.34 + 0.2 * (p.y + 0.25)) + c * exp(-abs(d) * 45.0) * 0.9, fillAA(d));
  }
  return o;
}

float gridL(vec2 q, float n, float w) { vec2 g = abs(fract(q * n + 0.5) - 0.5) / n; return lineAA(min(g.x, g.y), w); }

// 구역 썸네일: 채움 무늬 · 결과물 아이콘 · 포트 (UI U5.6)
vec4 zone(vec2 p, int id, vec3 accent, float act, float t) {
  float fill = v5.y, dB = sdRHex(p, 0.8, 0.08);
  vec3 col = vec3(0.0); float a = 0.0;
  float fB = fillAA(dB);
  vec3 bg = vec3(0.035, 0.055, 0.11) + accent * 0.05;
  vec2 q = p / 0.8;
  float pat = fill > 2.5 ? gridL(q, 7.0, 0.014) : fill > 1.5 ? gridL(q, 3.0, 0.018) : 0.0;
  if (fill > 0.5 && fill < 1.5) for (int i = 0; i < 5; i++) { vec2 c = vec2(fract(float(i) * 0.618 + 0.1) * 1.5 - 0.75, fract(float(i) * 0.382 + 0.27) * 1.5 - 0.75); pat = max(pat, fillAA(length(q - c) - 0.075)); }
  bg += accent * pat * 0.9 * mix(0.6, 1.0, act);
  col = mix(col, bg, fB); a = max(a, fB);
  // 결과물 아이콘은 가운데 어두운 원 위에
  if (id > 0) {
    float disk = fillAA(length(p) - 0.36);
    col = mix(col, vec3(0.02, 0.035, 0.075), disk * 0.92);
    vec4 ic = icon(id, p * 0.95, accent, act, t);
    col = mix(col, ic.rgb, ic.a);
  }
  float rim = 1.0 - smoothstep(0.022, 0.022 + fwidth(dB) * 1.5, abs(dB));
  col = mix(col, accent * 1.3 + 0.15, rim * 0.9); a = max(a, rim);
  return vec4(col, a);
}

float sdHand(vec2 p) {
  float d = sdRoundBox(p - vec2(0.01, -0.045), vec2(0.06, 0.055), 0.03);
  for (int i = 0; i < 4; i++) { float x = -0.042 + float(i) * 0.034; d = min(d, sdSeg(p, vec2(x, 0.0), vec2(x, i == 0 || i == 3 ? 0.07 : 0.095)) - 0.0135); }
  return min(d, sdSeg(p, vec2(0.055, -0.06), vec2(0.105, 0.005)) - 0.015);
}

void main() {
  vec2 p = vP;
  int id = int(v0.w + 0.5);
  vec3 accent = v1.rgb;
  float act = v1.a, t = uTime + v2.w;
  if (v2.z > 1.5 && v2.z < 2.5) { // 낱개
    vec4 i = icon(id, p * 0.36, accent, act, t);
    float g = exp(-max(length(p) - 0.5, 0.0) * 5.0) * 0.18 * smoothstep(1.15, 0.8, length(p));
    outColor = vec4(i.rgb * i.a + accent * g, max(i.a, g)) * v4.w;
    return;
  }
  float selected = v2.x, blocked = v4.x, dim = v4.y, old = v4.z;
  if (v2.z > 2.5) {
    vec4 z = zone(p, id, accent, act, t);
    float dEdge = abs(sdRHex(p, 0.86, 0.1));
    float ringA = 1.0 - smoothstep(0.018, 0.018 + fwidth(dEdge) * 1.5, dEdge);
    z.rgb = mix(z.rgb, vec3(1.25), ringA * selected); z.a = max(z.a, ringA * selected);
    // 칸 전체 가속: 장치처럼 노란 테두리가 12시에서 시계 방향으로 줄어든다 (B121)
    float zsg = v5.x, zea = fract(atan(p.x, p.y) / 6.2831853 + 1.0);
    float zarc = (1.0 - smoothstep(0.034, 0.034 + fwidth(dEdge) * 1.5, dEdge)) * step(1.0 - zsg, zea) * step(0.001, zsg);
    z.rgb = mix(z.rgb, vec3(1.0, 0.78, 0.38) * 1.5, zarc); z.a = max(z.a, zarc);
    // 막힌 장치를 품은 구역은 모서리에 빨간 점
    float dot_ = fillAA(length(p - vec2(0.45, 0.5)) - 0.075) * blocked * (0.55 + 0.45 * sin(uTime * 2.6));
    z.rgb = mix(z.rgb, vec3(1.7, 0.16, 0.2), dot_); z.a = max(z.a, dot_);
    outColor = z * v4.w;
    return;
  }
  bool manual = v2.z > 0.5;
  float pulse = 0.78 + 0.22 * sin(t * 3.0);
  float dBody = sdBody(p);

  // 포트는 평소에 그리지 않는다. 마우스를 올리거나 선을 끌 때 판 위에 크게 띄운다 (UI U5.2)
  float dOuter = dBody;
  vec3 col = vec3(0.0); float alpha = 0.0;

  float dSh = sdBody(p - vec2(0.03, -0.06));
  alpha = (1.0 - smoothstep(-0.04, 0.14, dSh)) * 0.55;
  float edge = 1.0 - smoothstep(0.95, 1.14, length(p));
  float halo = exp(-max(dOuter, 0.0) * 14.0) * selected * edge;
  col += vec3(0.8, 0.9, 1.0) * halo * 0.6; alpha = max(alpha, halo * 0.6);

  float fBody = fillAA(dBody);
  vec3 body = mix(vec3(0.09, 0.12, 0.19), vec3(0.22, 0.27, 0.37), p.y * 0.6 + 0.5);
  vec2 e = vec2(0.002, 0.0);
  vec2 n = normalize(vec2(sdBody(p + e.xy) - sdBody(p - e.xy), sdBody(p + e.yx) - sdBody(p - e.yx)) + 1e-5);
  body += smoothstep(-0.07, 0.0, dBody) * dot(n, normalize(vec2(-0.6, 0.8))) * 0.22;
  // 여섯 모서리의 나사
  for (int k = 0; k < 6; k++) { float a = float(k) * 1.0471976; vec2 bq = p - vec2(cos(a), sin(a)) * 0.74; body = mix(body, vec3(0.34, 0.4, 0.5), fillAA(length(bq) - 0.03)); body = mix(body, vec3(0.08, 0.10, 0.14), fillAA(length(bq) - 0.011)); }
  if (!manual) body = mix(body, accent * mix(0.25, 2.2, act * pulse), fillAA(sdRoundBox(p - vec2(0.0, -0.69), vec2(0.13, 0.022), 0.02)));
  col = mix(col, body, fBody); alpha = max(alpha, fBody);

  float dPanel = sdRHex(p, manual ? 0.66 : 0.56, 0.1);
  vec3 panel = vec3(0.03, 0.045, 0.085) + accent * 0.10 * max(0.0, 1.0 - length(p) / 0.75) * mix(0.5, 1.0, act);
  panel *= 1.0 - smoothstep(-0.14, 0.0, dPanel + 0.05 * p.y) * 0.5;
  if (manual && id == 0) panel += accent * 0.5 * lineAA(abs(sdRHex(p, 0.5, 0.06)), 0.006); // 낱개 받을 자리
  vec4 ic = icon(id, manual ? p * 1.1 : p * 0.74, accent, act, t);
  ic.rgb *= mix(1.0, 0.42, dim);
  if (manual && id != 0) ic.a *= 0.55;
  panel = mix(panel, ic.rgb, ic.a);
  col = mix(col, panel, fillAA(dPanel));
  if (manual) col = mix(col, vec3(0.75, 0.86, 1.0), fillAA(sdHand((p - vec2(0.5, -0.5)) * 0.85)) * 0.9);

  float ad = abs(dPanel), ln = 1.0 - smoothstep(0.010, 0.010 + fwidth(dPanel) * 1.5, ad);
  col += accent * (ln * 1.4 + exp(-ad * 22.0) * 0.35) * mix(0.28, pulse, act) * fBody;
  float ang = fract(atan(p.x, p.y) / 6.2831853 + 1.0);
  col += mix(accent, vec3(1.0), 0.55) * (1.0 - smoothstep(0.022, 0.022 + fwidth(dPanel), ad)) * step(ang, v2.y) * step(0.001, v2.y) * 1.6;

  // 상태는 테두리로만 (UI U7.1)
  float dEdge = abs(sdRHex(p, 0.86, 0.1));
  float ringA = 1.0 - smoothstep(0.018, 0.018 + fwidth(dEdge) * 1.5, dEdge);
  float blink = 0.55 + 0.45 * sin(uTime * 2.6);
  col = mix(col, vec3(1.7, 0.16, 0.2) * blink, ringA * blocked); alpha = max(alpha, ringA * blocked * blink);
  float dash = ringA * step(0.5, fract(atan(p.y, p.x) * 2.865 + 0.25)) * old;
  col = mix(col, vec3(0.72, 0.8, 0.95), dash); alpha = max(alpha, dash);
  col = mix(col, vec3(1.25), ringA * selected); alpha = max(alpha, ringA * selected);
  // 클릭 가속: 노란 테두리가 12시에서 시계 방향으로 줄어든다 (고른 장치여도 보인다)
  float sg = v5.x, ea = fract(atan(p.x, p.y) / 6.2831853 + 1.0);
  float ringS = 1.0 - smoothstep(0.034, 0.034 + fwidth(dEdge) * 1.5, dEdge);
  float arc = ringS * step(1.0 - sg, ea) * step(0.001, sg);
  float glowS = exp(-dEdge * 30.0) * step(1.0 - sg, ea) * step(0.001, sg) * 0.5;
  col = mix(col, vec3(1.0, 0.78, 0.38) * 1.5, max(arc, glowS)); alpha = max(alpha, max(arc, glowS));
  outColor = vec4(col, alpha) * v4.w;
}`;

export const WIRE_VS = `#version 300 es
layout(location=0) in vec2 corner;
layout(location=1) in vec4 a0; // 시작, 끝
layout(location=2) in vec4 a1; // 색, 시작까지의 길이
layout(location=3) in vec4 a2; // 굵기, 흐름, 불투명도, 끊긴 선
uniform vec2 uView;
out vec2 vP; flat out vec2 vA, vB; flat out vec4 v1, v2;
void main() {
  vec2 lo = min(a0.xy, a0.zw) - 0.2, hi = max(a0.xy, a0.zw) + 0.2;
  vP = mix(lo, hi, corner * 0.5 + 0.5); vA = a0.xy; vB = a0.zw; v1 = a1; v2 = a2;
  vec2 c = vP / uView * 2.0 - 1.0; gl_Position = vec4(c.x, -c.y, 0.0, 1.0);
}`;
export const WIRE_FS = `#version 300 es
precision highp float;
in vec2 vP; flat in vec2 vA, vB; flat in vec4 v1, v2;
uniform float uTime; out vec4 outColor;
void main() {
  vec2 ba = vB - vA, pa = vP - vA; float len = max(length(ba), 1e-4);
  float h = clamp(dot(pa, ba) / (len * len), 0.0, 1.0);
  float d = length(pa - ba * h), s = v1.w + h * len, w = fwidth(vP.x) + fwidth(vP.y);
  float line = 1.0 - smoothstep(v2.x, v2.x + w, d);
  if (v2.w > 0.5) line *= step(0.45, fract(s * 5.0));
  float f = fract(s * 2.2 - uTime * 1.5) - 0.5;
  float dot_ = (1.0 - smoothstep(0.032, 0.032 + w, length(vec2(f / 2.2, d)))) * v2.y;
  vec3 c = v1.rgb * (line * 0.95 + exp(-d * 26.0) * 0.14) + mix(v1.rgb, vec3(1), 0.6) * dot_ * 1.7;
  float a = max(max(line * 0.95, dot_), exp(-d * 26.0) * 0.15);
  outColor = vec4(c, a) * v2.z;
}`;

export const QUAD_VS = `#version 300 es
layout(location=0) in vec2 corner; out vec2 vUv;
void main() { vUv = corner * 0.5 + 0.5; gl_Position = vec4(corner, 0.0, 1.0); }`;

// 칸은 위아래가 평평한 육각 판이다. 열마다 반 칸씩 엇갈린다 (홀수 열이 아래로). 칸 사이 틈(변)이 선이 다니는 길이다.
// 판은 화면 가운데 놓인다 (가로 2R + (w − 1)·1.5R, 세로 h + 0.5).
// 구역 화면(uZone)에서는 빈 구역이 점선 테두리만 보이고 경계가 굵다 (UI U5.3 · U5.6)
export const GRID_FS = `#version 300 es
precision highp float;
in vec2 vUv; uniform vec2 uView, uSize; uniform float uMargin, uTime, uZone, uFade, uHex, uFlat; uniform vec4 uHover; out vec4 outColor;
const float R = 0.577350269;
float sdRoundBox(vec2 p, vec2 b, float r) { vec2 q = abs(p) - b + r; return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r; }
float sdHex(vec2 p, float r) { const vec3 k = vec3(-0.866025404, 0.5, 0.577350269); p = abs(p); p -= 2.0 * min(dot(k.xy, p), 0.0) * k.xy; p -= vec2(clamp(p.x, -k.z * r, k.z * r), r); return length(p) * sign(p.y); }
/** 칸 (열 cx, 줄 cy) 가 판 안인가 (hex.ts inBoard 와 같다). bw · bh 는 판 크기 */
bool onCell(float cx, float cy, float bw, float bh) {
  if (cx < 0.0 || cy < 0.0 || cx >= uSize.x || cy >= uSize.y) return false;
  float odd = mod(cx, 2.0);
  if (uFlat >= 0.0) { vec2 c = vec2(R + cx * 1.5 * R, 0.5 + cy + odd * 0.5); float fx = abs(c.x - bw * 0.5) * 1.7320508, fy = abs(c.y - bh * 0.5); return fy <= uFlat * 1.5 + 0.01 && fx + fy <= uFlat * 3.0 + 0.01; }
  if (uHex >= 0.0) { float d0 = cx - uHex, d1 = cy - (cx - odd) * 0.5 - (uHex - floor(uHex * 0.5)); return (abs(d0) + abs(d1) + abs(d0 + d1)) * 0.5 <= uHex + 0.5; }
  return true;
}
const vec2 DIRS[7] = vec2[7](vec2(0.0), vec2(0.0, -1.0), vec2(1.0, -1.0), vec2(1.0, 0.0), vec2(0.0, 1.0), vec2(-1.0, 1.0), vec2(-1.0, 0.0));
void main() {
  vec2 v = vec2(vUv.x, 1.0 - vUv.y) * uView - uMargin;
  float w = fwidth(v.x);
  // 육각 판은 반지름이 짝수면 가운데 열이 짝수라 상자에 꼭 맞고(반 칸 없음), 홀수면 반 칸 아래로 내려간다 (hex.ts boardH 와 같다)
  float bw = 2.0 * R + (uSize.x - 1.0) * 1.5 * R, bh = uSize.y + (uFlat >= 0.0 ? 0.0 : uHex >= 0.0 ? mod(uHex, 2.0) * 0.5 : uSize.x > 1.0 ? 0.5 : 0.0);
  vec2 o = vec2((uSize.x - bw) * 0.5, (uSize.y - bh) * 0.5), p = v - o;
  // 가장 가까운 칸 (축 좌표 반올림)
  vec2 h = p - vec2(R, 0.5);
  float q = h.x / (1.5 * R), r = -h.x / (3.0 * R) + h.y / (3.0 * R) * 1.7320508;
  float s = -q - r, rq = floor(q + 0.5), rr = floor(r + 0.5), rs = floor(s + 0.5);
  float dq = abs(rq - q), dr = abs(rr - r), ds = abs(rs - s);
  if (dq > dr && dq > ds) rq = -rr - rs; else if (dr > ds) rr = -rq - rs;
  float cx = rq, odd = mod(cx, 2.0), cy = rr + (cx - odd) * 0.5;
  vec2 c = vec2(R + cx * 1.5 * R, 0.5 + cy + odd * 0.5), lp = p - c;
  bool on = onCell(cx, cy, bw, bh);
  // 판 테두리: 직사각 판은 둥근 사각형. 육각 판은 판 안 칸들의 바깥 둘레를 0.13 칸 밖에서 그대로 따라간다
  // (가장 가까운 칸과 그 둘레 6칸 가운데 판 안인 칸의 육각을 합친 거리)
  float box = sdRoundBox(v - uSize * 0.5, vec2(bw, bh) * 0.5 + 0.13, 0.2);
  if (uHex >= 0.0 || uFlat >= 0.0) {
    box = 1e3;
    for (int k = 0; k < 7; k++) {
      float nq = rq + DIRS[k].x, nr = rr + DIRS[k].y, nodd = mod(nq, 2.0), ny = nr + (nq - nodd) * 0.5;
      if (onCell(nq, ny, bw, bh)) box = min(box, sdHex(p - vec2(R + nq * 1.5 * R, 0.5 + ny + nodd * 0.5), 0.5 + 0.13));
    }
  }
  float inside = 1.0 - smoothstep(-w, w, box);
  vec3 col = vec3(0.012, 0.02, 0.05) * inside; float a = 0.9 * inside;
  float d = sdHex(lp, uZone > 0.5 ? 0.41 : 0.47);
  float plate = (1.0 - smoothstep(-w, w, d)) * (on ? 1.0 : 0.0);
  float hot = uHover.z > 0.5 && vec2(cx, cy) == uHover.xy ? 1.0 : 0.0;
  col = mix(col, (uZone > 0.5 ? vec3(0.025, 0.04, 0.085) : vec3(0.045, 0.07, 0.15)) + vec3(0.06, 0.12, 0.24) * hot, plate);
  float rw = uZone > 0.5 ? 0.009 : 0.005;
  float rim = (1.0 - smoothstep(rw, rw + w * 1.5, abs(d))) * (on ? 1.0 : 0.0);
  if (uZone > 0.5) rim *= step(0.5, fract(atan(lp.y, lp.x) * 2.865 + 0.25));
  col += vec3(0.1, 0.17, 0.33) * rim * (uZone > 0.5 ? 1.6 : 1.0) * (0.6 + hot);
  float fw = uZone > 0.5 ? 0.016 : 0.008;
  float fr = 1.0 - smoothstep(fw, fw + w * 1.5, abs(box));
  col += vec3(0.2, 0.32, 0.62) * (fr * 0.8 + exp(-abs(box) * 14.0) * 0.08); a = max(a, max(fr, exp(-abs(box) * 14.0) * 0.1));
  // 판이 드러나는 정도 (처음에는 판 없이 광활한 우주)
  outColor = vec4(col, a) * uFade;
}`;

export const BRIGHT_FS = `#version 300 es
precision highp float;
in vec2 vUv; uniform sampler2D uTex; out vec4 o;
void main() { vec3 c = texture(uTex, vUv).rgb; float l = max(c.r, max(c.g, c.b)); o = vec4(c * smoothstep(0.75, 1.5, l), 1.0); }`;
export const BLUR_FS = `#version 300 es
precision highp float;
in vec2 vUv; uniform sampler2D uTex; uniform vec2 uStep; out vec4 o;
void main() {
  vec3 c = texture(uTex, vUv).rgb * 0.227;
  c += (texture(uTex, vUv + uStep * 1.385).rgb + texture(uTex, vUv - uStep * 1.385).rgb) * 0.316;
  c += (texture(uTex, vUv + uStep * 3.231).rgb + texture(uTex, vUv - uStep * 3.231).rgb) * 0.07;
  o = vec4(c, 1.0);
}`;
export const FINAL_FS = `#version 300 es
precision highp float;
in vec2 vUv; uniform sampler2D uTex, uBloom; out vec4 o;
void main() {
  vec4 s = texture(uTex, vUv); vec3 b = texture(uBloom, vUv).rgb * 0.75;
  vec3 c = 1.0 - exp(-(s.rgb + b) * 1.25);
  o = vec4(c, clamp(max(s.a, max(c.r, max(c.g, c.b)) ), 0.0, 1.0));
}`;
