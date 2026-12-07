// 조립기 장치 — 텍스처 없이 SDF(거리 함수)로 그리는 2D 셰이더 (URP, Universal/2D 렌더러 공용)
//
// 사용법: SpriteRenderer에 "Square" 스프라이트를 넣고 이 셰이더로 만든 머티리얼을 지정.
// 장치마다 다른 상태값은 SpriteRenderer.color(정점 색)로 넘긴다 → 머티리얼이 하나라 배칭이 깨지지 않음.
//   color.r = Active   (0 대기 ~ 1 가동)
//   color.g = Selected (0 ~ 1, 외곽 발광)
//   color.b = Progress (0 ~ 1, 테두리 진행도. 0이면 표시 안 함)
//   color.a = 전체 투명도
// 발광(1.0 넘는 HDR 값)은 카메라 HDR + URP Bloom이 번지게 만든다.

Shader "Universe/AssemblerDevice"
{
    Properties
    {
        [HDR] _Accent       ("Accent (발광색)", Color) = (0.22, 0.84, 1.0, 1)
        _BodyDark           ("Body Dark", Color) = (0.09, 0.12, 0.19, 1)
        _BodyLight          ("Body Light", Color) = (0.20, 0.25, 0.35, 1)
        _PanelColor         ("Panel Color", Color) = (0.035, 0.05, 0.09, 1)
        _GlowStrength       ("Glow Strength", Range(0, 4)) = 1.6
        _PulseSpeed         ("Pulse Speed", Range(0, 10)) = 3
        _Inset              ("Margin for Halo", Range(1, 1.4)) = 1.15
        _CellSize           ("Cell Size (world units)", Float) = 1
        [HideInInspector] _MainTex ("Sprite", 2D) = "white" {}
    }

    SubShader
    {
        Tags { "RenderType"="Transparent" "Queue"="Transparent" "RenderPipeline"="UniversalPipeline"
               "IgnoreProjector"="True" "CanUseSpriteAtlas"="True" "PreviewType"="Plane" }
        Blend One OneMinusSrcAlpha   // 프리멀티플라이드 알파: 발광은 더해지고 몸체는 덮음
        ZWrite Off
        Cull Off

        Pass
        {
            HLSLPROGRAM
            #pragma vertex vert
            #pragma fragment frag
            #include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Core.hlsl"

            CBUFFER_START(UnityPerMaterial)
                half4 _Accent, _BodyDark, _BodyLight, _PanelColor;
                half  _GlowStrength, _PulseSpeed, _Inset;
                float _CellSize;
                float4 _MainTex_ST;
            CBUFFER_END

            struct Attributes { float4 positionOS : POSITION; float2 uv : TEXCOORD0; half4 color : COLOR; };
            struct Varyings   { float4 positionCS : SV_POSITION; float2 uv : TEXCOORD0; half4 state : COLOR; float phase : TEXCOORD1; };

            Varyings vert (Attributes v)
            {
                Varyings o;
                o.positionCS = TransformObjectToHClip(v.positionOS.xyz);
                o.uv = v.uv;
                o.state = v.color;
                // 장치마다 깜빡임 타이밍을 살짝 어긋나게: 칸 중심의 월드 좌표로 해시
                // (스프라이트 배칭 시 오브젝트 원점이 사라지므로 정점 위치 - uv 오프셋으로 중심을 구함)
                float3 w = TransformObjectToWorld(v.positionOS.xyz);
                float2 center = round((w.xy - (v.uv - 0.5) * _CellSize) * 2.0);   // 반 칸 단위로 스냅해 오차 제거
                o.phase = frac(sin(dot(center, float2(12.9898, 78.233))) * 43758.5453) * 6.2831853;
                return o;
            }

            // ---------- SDF 도형 ----------
            float sdRoundBox(float2 p, float2 b, float r)
            {
                float2 q = abs(p) - b + r;
                return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
            }
            float fillAA(float d) { float w = max(fwidth(d), 1e-5); return saturate(0.5 - d / w); }

            float sdBody (float2 p) { return sdRoundBox(p, float2(0.74, 0.74), 0.16); }
            float sdPorts(float2 p)
            {
                float2 a = abs(p);
                float h = sdRoundBox(float2(a.x - 0.80, p.y), float2(0.09, 0.17), 0.04);
                float v = sdRoundBox(float2(p.x, a.y - 0.80), float2(0.17, 0.09), 0.04);
                return min(h, v);
            }
            float sdPanel(float2 p) { return sdRoundBox(p, float2(0.47, 0.47), 0.12); }

            // 입체 구 하나 그리기 (원자)
            float3 DrawSphere(float3 col, float2 p, float2 c, float r, float3 baseCol)
            {
                float cov = fillAA(length(p - c) - r);
                float2 q = (p - c) / r;
                float d2 = dot(q, q);
                if (d2 >= 1.0) return col;
                float3 n = float3(q, sqrt(1.0 - d2));
                float3 L = normalize(float3(-0.5, 0.6, 0.8));
                float diff = max(dot(n, L), 0.0);
                float spec = pow(max(reflect(-L, n).z, 0.0), 24.0);
                float rim  = pow(1.0 - n.z, 3.0);
                float3 s = baseCol * (0.25 + 0.95 * diff) + spec * 0.9 + baseCol * rim * 0.6;
                return lerp(col, s, cov);
            }

            // 가운데 아이콘 — 장치 종류별로 이 함수만 바꾸면 된다 (조립기: 원자 4개 묶음)
            float3 Icon(float3 col, float2 p, float active, float t)
            {
                float a = t * 0.48 * active;
                float cs = cos(a), sn = sin(a);
                float2 q = float2(cs * p.x - sn * p.y, sn * p.x + cs * p.y);
                q *= 1.0 + 0.03 * sin(t * 3.0) * active;
                col = DrawSphere(col, q, float2( 0.00,  0.16), 0.10, float3(0.62, 0.45, 1.00));
                col = DrawSphere(col, q, float2(-0.12,  0.03), 0.12, float3(0.25, 0.55, 1.00));
                col = DrawSphere(col, q, float2( 0.12,  0.03), 0.12, float3(1.00, 0.62, 0.22));
                col = DrawSphere(col, q, float2( 0.00, -0.11), 0.12, float3(1.00, 0.32, 0.36));
                return col;
            }

            half4 frag (Varyings i) : SV_Target
            {
                float2 uv = i.uv;
                float2 p  = (uv * 2.0 - 1.0) * _Inset;
                float active = i.state.r, selected = i.state.g, progress = i.state.b, master = i.state.a;
                float t = _Time.y + i.phase;
                float pulse = 0.75 + 0.25 * sin(t * _PulseSpeed);
                float3 accent = _Accent.rgb;

                float dBody = sdBody(p), dPorts = sdPorts(p);
                float dOuter = min(dBody, dPorts);
                float2 a = abs(p);

                float3 col = 0;
                float alpha = 0;

                // 1) 바닥 그림자
                float2 so = p - float2(0.03, -0.06);
                float dSh = min(sdBody(so), sdPorts(so));
                alpha = (1.0 - smoothstep(-0.04, 0.14, dSh)) * 0.55;

                // 2) 선택 외곽 발광 (쿼드 가장자리에서 0으로 사라지게)
                float edge = 1.0 - smoothstep(0.92, 1.12, max(a.x, a.y));
                float halo = exp(-max(dOuter, 0.0) * 14.0) * selected * (0.6 + 0.4 * pulse) * edge;
                col += accent * halo * 1.2;
                alpha = max(alpha, halo * 0.8);

                // 3) 포트 + 발광 띠
                float fPorts = fillAA(dPorts);
                float3 portCol = lerp(float3(0.10, 0.13, 0.19), float3(0.20, 0.25, 0.34), uv.y);
                float stripH = fillAA(sdRoundBox(float2(a.x - 0.85, p.y), float2(0.018, 0.11), 0.015));
                float stripV = fillAA(sdRoundBox(float2(p.x, a.y - 0.85), float2(0.11, 0.018), 0.015));
                portCol += accent * max(stripH, stripV) * lerp(0.35, 2.2, active);
                col = lerp(col, portCol, fPorts);
                alpha = max(alpha, fPorts);

                // 4) 몸체: 그라데이션 + 베벨 + 볼트 + 상태등
                float fBody = fillAA(dBody);
                float3 bodyCol = lerp(_BodyDark.rgb, _BodyLight.rgb, uv.y);
                float e = 0.002;
                float2 n = normalize(float2(sdBody(p + float2(e, 0)) - sdBody(p - float2(e, 0)),
                                            sdBody(p + float2(0, e)) - sdBody(p - float2(0, e))) + 1e-5);
                bodyCol += smoothstep(-0.07, 0.0, dBody) * dot(n, normalize(float2(-0.6, 0.8))) * 0.22;
                float2 bq = a - 0.60;
                bodyCol = lerp(bodyCol, float3(0.32, 0.38, 0.48), fillAA(length(bq) - 0.035));
                bodyCol = lerp(bodyCol, float3(0.08, 0.10, 0.14), fillAA(length(bq) - 0.013));
                float status = fillAA(sdRoundBox(p - float2(0.0, -0.645), float2(0.13, 0.024), 0.02));
                bodyCol = lerp(bodyCol, accent * lerp(0.25, 2.4, active * pulse), status);
                col = lerp(col, bodyCol, fBody);
                alpha = max(alpha, fBody);

                // 5) 안쪽 패널 + 아이콘
                float dPanel = sdPanel(p);
                float fPanel = fillAA(dPanel);
                float3 panelCol = _PanelColor.rgb + accent * 0.10 * saturate(1.0 - length(p) / 0.7) * active;
                panelCol *= 1.0 - smoothstep(-0.14, 0.0, sdPanel(p + float2(0.0, 0.05))) * 0.6;
                panelCol = Icon(panelCol, p, active, t);
                col = lerp(col, panelCol, fPanel);

                // 6) 패널 테두리 발광 + 진행도
                float ad = abs(dPanel);
                float line_ = 1.0 - smoothstep(0.010, 0.010 + fwidth(dPanel) * 1.5, ad);
                float glow = exp(-ad * 22.0);
                float rimI = lerp(0.18, 1.0, active) * lerp(1.0, pulse, active);
                col += accent * (line_ * _GlowStrength + glow * 0.45) * rimI;

                float ang = frac(atan2(p.x, p.y) / 6.2831853 + 1.0);   // 12시부터 시계 방향
                float pm = step(ang, progress) * step(0.001, progress);
                col += lerp(accent, 1.0, 0.55) * line_ * pm * 2.0;

                return half4(col * master, alpha * master);   // HDR 그대로 출력 → Bloom이 처리
            }
            ENDHLSL
        }
    }
}
