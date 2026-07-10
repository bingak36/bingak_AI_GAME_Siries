# 온라인 보드게임 플랫폼 구축 계획 (체스 · 텍사스 홀덤)

## Context

빈 저장소(`bingak_AI_GAME_Siries`)에서 시작하는 그린필드 프로젝트.

**목표**: Vercel에 배포되는 온라인 보드게임 플랫폼. 별도의 게임 DB 없이, **방장(호스트) 브라우저가 게임 서버 역할**을 하고, 다른 네트워크에 있는 유저도 방 코드로 접속해 플레이할 수 있어야 한다. 최초 게임은 **체스**와 **텍사스 홀덤 포커** 2종.

**핵심 제약과 해법**:
- Vercel은 서버리스 → 상시 WebSocket 게임 서버 불가 → **WebRTC DataChannel P2P** 사용.
- 방장이 서버 역할 → **호스트 권위(host-authoritative) 모델**: 방장 브라우저에서 게임 엔진 실행, 게스트는 행동 의도(intent)만 전송, 방장이 검증 후 상태를 브로드캐스트.
- 다른 네트워크 간 연결 → WebRTC 연결 성립에 시그널링(SDP 교환)이 필요. **자체 시그널링 서버**(사용자 선택): Vercel 서버리스 함수 + Upstash Redis 무료 티어. Redis는 연결 중개용 임시 메시지만 담고 TTL로 자동 소멸 — **게임 데이터·계정·전적은 일절 저장하지 않음** (사실상 "DB 없음" 유지).

**사용자 결정 사항** (질의응답 결과):
- 포커: 텍사스 홀덤
- 스택: Vite + React + TypeScript (정적 SPA + Vercel 서버리스 `api/` 함수)
- 시그널링: 자체 서버 (Vercel Functions + Upstash Redis)

## 기술 스택

| 영역 | 선택 | 비고 |
|---|---|---|
| 프론트엔드 | Vite + React 18 + TypeScript | 정적 SPA, Vercel 배포 |
| 라우팅 | react-router-dom | `/`, `/room/:code` |
| 상태 관리 | zustand | 경량, 게임/연결 상태 분리 |
| P2P 통신 | 브라우저 내장 RTCPeerConnection + RTCDataChannel | 라이브러리 없이 직접 구현 (자체 시그널링이므로 PeerJS 불필요) |
| 시그널링 | Vercel Serverless Functions (`api/`) + `@upstash/redis` | HTTP 폴링 방식, 모든 키 TTL 부여 |
| NAT 통과 | Google 공용 STUN + (선택) Open Relay 무료 TURN | TURN은 env 설정으로 주입, 대칭 NAT 대비 |
| 체스 규칙 | `chess.js` | 캐슬링·앙파상·프로모션·무승부 규칙 검증 완비 |
| 체스 보드 UI | `react-chessboard` | chess.js와 표준 조합 |
| 포커 족보 판정 | `pokersolver` | 쇼다운 핸드 비교 |
| 테스트 | vitest | 엔진(순수 로직) 단위 테스트 |

## 아키텍처

```
[게스트 A 브라우저] ──┐
[게스트 B 브라우저] ──┼── WebRTC DataChannel ──▶ [방장 브라우저 = 게임 서버]
[게스트 C 브라우저] ──┘                              │ 게임 엔진 실행·검증·브로드캐스트
        ▲                                            ▲
        └── 연결 성립 시에만 ── Vercel api/* + Upstash Redis (시그널링 전용, TTL 소멸)
```

- **연결 후에는 시그널링 서버를 전혀 거치지 않음**. 모든 게임 트래픽은 P2P.
- 토폴로지는 스타형: 게스트끼리는 직접 연결하지 않고 항상 방장을 경유.
- 시그널링은 trickle ICE 대신 **vanilla ICE**(후보 수집 완료 후 SDP 1회 교환)로 단순화 — HTTP 폴링과 궁합이 좋음.

### 시그널링 프로토콜 (api/)

| 엔드포인트 | 동작 |
|---|---|
| `POST /api/room` | 방 생성: 6자리 방 코드 발급, `room:{code}` 저장 (게임 종류, 상태, TTL 6h) |
| `GET /api/room?code=` | 방 존재/상태 확인 (게스트 입장 전 검증) |
| `POST /api/signal` | SDP offer/answer 메시지 push (`signal:{code}:{to}` 리스트, TTL 120s) |
| `GET /api/signal?code=&for=` | 자기 앞으로 온 메시지 pop (읽으면 삭제) |

- 방장은 방이 열려있는 동안 2초 간격 폴링으로 신규 게스트 offer 수신, 게스트는 answer 수신까지 1초 간격 폴링. DataChannel 열리면 양쪽 모두 폴링 중단.
- Redis에는 위 두 종류의 키만 존재하며 전부 TTL로 자동 삭제.

### P2P 메시지 프로토콜 (`src/net/protocol.ts`)

```
게스트→방장: JOIN(닉네임), INTENT(게임별 행동), CHAT, PING
방장→게스트: WELCOME(좌석/방 정보), STATE(공개 상태), PRIVATE_STATE(개인 카드 등),
             PLAYER_JOINED/LEFT, ERROR, GAME_OVER, CHAT, PONG
```

- **은닉 정보 처리(포커 핵심)**: 방장은 각 게스트에게 본인 홀 카드만 `PRIVATE_STATE`로 개별 전송. 공개 상태(`STATE`)에는 커뮤니티 카드·팟·베팅만 포함.
- 신뢰 모델: 방장은 신뢰된 주체(방장은 이론상 전체 카드 열람 가능). 지인 간 플레이 전제. 멘탈 포커(암호학적 셔플)는 명시적 향후 과제.

### 디렉터리 구조

```
├─ api/                      # Vercel 서버리스 함수 (시그널링 전용)
│  ├─ room.ts
│  └─ signal.ts
├─ src/
│  ├─ main.tsx / App.tsx     # 라우팅
│  ├─ net/                   # 통신 계층 (게임과 무관한 순수 통신)
│  │  ├─ signaling.ts        # 시그널링 API 클라이언트 (폴링)
│  │  ├─ webrtc.ts           # RTCPeerConnection 래퍼 (vanilla ICE)
│  │  ├─ host.ts             # HostSession: N명 수용, 메시지 라우팅, 재접속 처리
│  │  ├─ guest.ts            # GuestSession: 접속·재접속, intent 전송
│  │  └─ protocol.ts         # 메시지 타입 정의 (공용)
│  ├─ engine/                # 게임 엔진 (UI 없는 순수 로직, 방장에서만 실행)
│  │  ├─ types.ts            # GameEngine 공통 인터페이스
│  │  ├─ chess/engine.ts     # chess.js 래핑, intent 검증
│  │  └─ poker/              # 홀덤: 상태머신, 베팅 규칙, 사이드팟, 쇼다운
│  ├─ games/                 # 게임별 UI (방장/게스트 공용, STATE 렌더링)
│  │  ├─ chess/
│  │  └─ poker/
│  ├─ lobby/                 # 홈(닉네임·방 생성/참가), 대기실(인원·게임선택·시작)
│  ├─ store/                 # zustand 스토어 (connection, room, game)
│  └─ ui/                    # 공용 컴포넌트, 채팅
├─ vercel.json               # SPA rewrite (/api 제외 → index.html)
└─ docs/PLAN.md              # 본 계획서 보관 (사용자 요청)
```

**GameEngine 공통 인터페이스** — 게임 추가가 목표이므로 처음부터 플러그인 구조:

```ts
interface GameEngine<S, I> {
  init(players: Player[], options): S
  applyIntent(state: S, playerId: string, intent: I): Result<S>   // 검증 포함
  publicView(state: S): PublicState                               // 전원 공통
  privateView(state: S, playerId: string): PrivateState | null    // 개인별 (홀 카드)
  isGameOver(state: S): GameResult | null
}
```

## 게임 사양

### 체스 (2인)
- chess.js가 규칙 전부 담당(합법 수, 체크메이트, 스테일메이트, 3회 동형반복, 50수 규칙, 프로모션).
- 기능: 색 배정(랜덤/방장 선택), 기권, 무승부 제안/수락, 마지막 수 하이라이트, 이동 기록(SAN).
- 시간제한(체스 클럭)은 v1 제외, 구조만 열어둠.

### 텍사스 홀덤 (2~8인)
- 상태머신: `WAITING → PREFLOP → FLOP → TURN → RIVER → SHOWDOWN → (다음 핸드)`.
- 베팅: fold/check/call/bet/raise/all-in, 최소 레이즈 규칙, **사이드팟**, 블라인드·딜러 버튼 로테이션, 헤즈업 블라인드 규칙.
- 칩은 **세션 단위** (DB 없음 → 영속 불가): 시작 칩·블라인드는 방장이 대기실에서 설정, 파산 시 방장 승인 리바이.
- 행동 시간제한(예: 30초, 초과 시 체크/폴드)으로 잠수 방지.
- 쇼다운: pokersolver로 승자·족보 판정, 결과 연출 후 다음 핸드.

### 공통 (로비/대기실)
- 닉네임은 localStorage 저장 (계정 없음).
- 방 코드 6자리 영숫자, URL 공유 지원 (`/room/ABC123`).
- 대기실: 참가자 목록, 게임 종류·옵션 선택(방장), 전원 준비 → 시작.
- 게스트 이탈: 체스는 일시정지 후 재접속 대기, 포커는 해당 핸드 자동 폴드.
- 재접속: 게스트는 같은 방 코드로 재입장 → 방장이 좌석 복원 후 현재 STATE 재전송.
- 방장 이탈 = 방 종료 (호스트 마이그레이션은 향후 과제, 전원에게 안내 표시).
- 간단한 텍스트 채팅.

## 구현 마일스톤

1. **M0 — 보관용 계획서 + 스캐폴드**: 본 계획을 `docs/PLAN.md`로 저장(사용자 요청 사항). Vite+React+TS 초기화, vercel.json, api/ 함수 골격, 라우팅·로비 뼈대.
2. **M1 — 시그널링 + P2P 연결**: api/room·api/signal 구현, `src/net/*` 완성. 검증: 방 생성 → 다른 브라우저에서 코드 입장 → DataChannel로 채팅 주고받기.
3. **M2 — 대기실 + 게임 프레임**: HostSession/GuestSession에 GameEngine 연결, 대기실 UI, STATE/PRIVATE_STATE 동기화 프레임.
4. **M3 — 체스**: engine/chess + games/chess UI. 2브라우저 대국 완주 검증.
5. **M4 — 포커**: engine/poker(단위 테스트 중점: 사이드팟, 최소레이즈, 족보 비교) + games/poker UI. 3~4인 핸드 완주 검증.
6. **M5 — 안정화 + 배포**: 재접속 흐름, 에러/연결 끊김 UX, 모바일 반응형, Vercel 프로덕션 배포 + Upstash env 설정.

## 사용자 준비 사항 (배포 시)

- [Upstash](https://upstash.com) 무료 계정 → Redis 생성 → Vercel 프로젝트 env에 `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` 등록.
- (선택) 대칭 NAT 유저 대비 TURN: Open Relay 무료 크리덴셜을 `VITE_TURN_*` env로 주입. 미설정 시 STUN만 사용.
- 로컬 개발은 `vercel dev`(api/ 함수 포함 실행). Upstash env는 `.env.local`에.

## 검증 방법

- **엔진 단위 테스트 (vitest)**: 포커 — 족보 비교, 사이드팟 분배, 최소 레이즈, 블라인드 로테이션, 올인 시나리오. 체스 — intent 검증 경계(비합법 수 거부, 차례 아닌 플레이어 거부).
- **연결 통합 검증**: 로컬 `vercel dev` + 일반/시크릿 창 2~4개로 방 생성→입장→게임 완주. 네트워크 분리 검증은 배포 후 PC(유선)와 휴대폰(LTE, Wi-Fi 끔)으로 실제 교차 네트워크 접속 테스트.
- **장애 시나리오**: 게임 중 게스트 새로고침 → 재접속 복원 확인, 방장 종료 → 게스트 안내 표시 확인, 잘못된 방 코드 → 에러 UX 확인.
