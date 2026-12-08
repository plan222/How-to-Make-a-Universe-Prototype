# 우주를 만드는 법 (How to Make a Universe)

쿼크 하나에서 시작해 태양 하나를 피우는 인크리멘탈 + 자동화 웹 게임의 프로토타입.

**플레이: https://plan222.github.io/How-to-Make-a-Universe-Prototype/** — main 에 push 하면 테스트를 거쳐 자동으로 올라간다.

## 실행

```
npm install
npm run dev
```

PC 브라우저(WebGL2), 1920 × 1080 기준. 진행은 브라우저에 자동으로 저장된다.

| 명령 | 하는 일 |
|---|---|
| `npm test` | 시뮬레이션 코어 테스트 |
| `npm run test:e2e` | 브라우저 조작 테스트 (처음 한 번 `npx playwright install chromium`) |
| `npm run typecheck` · `npm run build` | 타입 검사 · 배포용 빌드 (`dist/`) |

## 시나리오

주소 뒤에 `?scenario=이름` 을 붙이면 그 상황에서 시작한다. 실제 저장은 건드리지 않는다.
지금 수치로는 공간 왜곡 2단계부터 정상 플레이로 닿기 어려워서, 그 뒤는 시나리오로 본다 (`ROADMAP.md` 결정 1).

| 이름 | 상황 |
|---|---|
| `start` | 새 게임 |
| `generators` | 생성기를 놓고 이은 직후 (기초 보관함 전) |
| `connect` | 초반 안내를 마치고 전자 · 수소까지 해금 |
| `auto` | 자동 수소 한 줄 → 공허주머니 |
| `warp1` | 공간 왜곡 1단계 해금 직후, 빈 장치 하나 |
| `warp2` | 2단계, 1단계 수소 장치로 채운 판 |
| `depth6` | 6단계 (내부 5 × 5, 생산량 Lv.16) |
| `depth10` | 10단계로 채운 판 |
| `elements` | 원소 17종을 모두 만드는 판 |
| `star` | 항성 조립기에 붓는 중 (37%) |
| `ending` | 태양 완성 10초 전 |
| `gallery` | 모든 장치와 상태 모음 |

## 문서

작업 규칙 `CLAUDE.md` · 작업 순서와 결정 `ROADMAP.md` · 기획 `Docs/PRD.md` · 수치 `Docs/NUMBERS.md` · 화면 `Docs/UI.md`
