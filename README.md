# 빙각 살롱

Vercel 서버리스 시그널링과 WebRTC DataChannel을 사용하는 온라인 체스·텍사스 홀덤 게임입니다. 방장 브라우저가 게임 규칙과 상태를 관리합니다.

## 실행

```powershell
npm install
npm run dev
```

- 테스트: `npm test`
- 프로덕션 빌드: `npm run build`

## 배포 전 필수 환경 변수

Vercel 환경에는 아래 두 값이 반드시 필요합니다. 프로덕션에서 값이 빠지면 시그널링 API는 인메모리 폴백 대신 `503 SIGNALING_UNAVAILABLE`을 반환합니다.

```text
UPSTASH_REDIS_REST_URL=
UPSTASH_REDIS_REST_TOKEN=
```

선택적으로 대칭 NAT 환경을 위해 TURN을 설정할 수 있습니다.

```text
VITE_TURN_URL=
VITE_TURN_USERNAME=
VITE_TURN_CREDENTIAL=
```

## 확인한 흐름

방 생성 → 초대 코드 입장 → WebRTC 연결 → 준비 완료 → 게임 시작 → 채팅·게임 상태 동기화 → 게스트 새로고침 후 재접속을 지원합니다.