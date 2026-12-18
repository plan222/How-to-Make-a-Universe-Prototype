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
공간 확장 3 뒤는 정상 플레이로 오래 걸려서 시나리오로 본다 (`ROADMAP.md` 결정 1).

| 이름 | 상황 |
|---|---|
| `start` | 새 게임 (8 × 6, 장치 한도 12) |
| `generators` | 생성기를 놓고 이은 직후 (기초 보관함 전) |
| `connect` | 초반 안내를 마치고 전자 · 수소까지 해금 (8 × 6) |
| `auto` | 16 × 12 판, 자동 수소 한 줄 → 공허주머니 |
| `expand2` | 공간 확장 2 직전 (16 × 12 판에 수소 줄 · 보관함, 에너지 넉넉) |
| `zone2` | 공간 확장 2 직후, 가운데 B2 에 수소 구역 |
| `zone3` | 공간 확장 3, 수소 구역으로 채운 판 |
| `depth6` | 6단 판 (생산량 Lv.16) |
| `depth9` | 마지막 판 9단 (생산량 Lv.40) |
| `zones` | 구역 썸네일 모음 (빈 · 조금 · 가득, 결과물마다, 막힌 것) |
| `elements` | 원소 17종을 모두 만드는 판 |
| `star` | 태양 설계도에 붓는 중 (37%) |
| `ending` | 태양 완성 10초 전 |
| `gallery` | 모든 장치와 상태 모음 |
| `bigbang` | 빅뱅 3분: 8 × 6 판에 천체 설계도를 놓고 양성자를 붓는 중 |
| `snowflake` | 눈송이 차례, 공간 확장 5 판 (1단 화면에서 3 × 3 설계도를 놓는다) |
| `halley` | 핼리 혜성: 3단 판의 2단 구역 칸에 천체 조립기 63% |
| `storage` | 보관함 하나가 세 재료를 따로 내보내 1m 바위 조립기에 댄다 |
| `sky` | 목성까지 만든 판: 별똥별 · 혜성 · 유성우가 지나간다 |

## 문서

작업 규칙 `CLAUDE.md` · 작업 순서와 결정 `ROADMAP.md` · 기획 `Docs/PRD.md` · 수치 `Docs/NUMBERS.md` · 화면 `Docs/UI.md`
