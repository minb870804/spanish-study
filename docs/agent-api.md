# AI 일정 연결 (agentApi)

AI 에이전트가 minb 일정을 조회·추가·수정·완료·삭제하는 API와 MCP.

| 대상 | 조회 | 추가·수정·삭제 |
|---|---|---|
| 개인 일정 | 가능 | '쓰기 허용' 키만 |
| 공유 일정 | 가능 | 불가 |
| 반복 일정 | 가능 | 불가 |
| 하루 메모·일기·독서 | 불가 | 불가 |

## 연결하기
1. minb 앱 → 설정 → AI 연결에서 AI마다 키를 만든다. 키는 한 번만 보인다. 채팅창에는 붙여 넣지 않는다.
2. `mcp/` 폴더를 `~/.local/share/minb-mcp`로 복사하고 그 안에서 `npm ci`를 실행한다.
3. `sh ~/.local/share/minb-mcp/save-key.sh claude`로 키를 저장한다(코덱스는 `codex`).
4. 등록한다.

```sh
claude mcp add minb-schedule --scope user -e MINB_API_KEY_FILE="$HOME/.config/minb/claude.key" -- node "$HOME/.local/share/minb-mcp/index.mjs"
codex mcp add minb-schedule --env MINB_API_KEY_FILE="$HOME/.config/minb/codex.key" -- node "$HOME/.local/share/minb-mcp/index.mjs"
```

## HTTP
주소: `https://asia-northeast3-minb-spanish-study.cloudfunctions.net/agentApi/v1`, 헤더: `Authorization: Bearer <키>`

| 요청 | 내용 |
|---|---|
| `GET /me` | 연결 이름, 쓰기 여부, 분류 목록 |
| `GET /events?from=&to=&scope=&q=` | 일정 조회(최대 366일) |
| `POST /events` | 추가. `text`·`date` 필수. 같은 `requestKey`로 다시 보내면 한 번만 만든다 |
| `PATCH /events/{date}/{id}` | 바꿀 항목만 보낸다. `done`, `date`(이동) 포함 |
| `DELETE /events/{date}/{id}` | 삭제 |
| `GET /changes?limit=` | AI가 바꾼 기록(이전·이후 내용) |

- 시각은 모두 한국 시간. 알림을 정하지 않으면 앱처럼 당일 08:00 알림이 붙고, `reminderTime: null`이면 없다.
- 키는 SHA-256 값만 `agentKeys`에, 변경 기록은 `agentAccounts/{uid}/logs`에 둔다. 둘 다 보안 규칙에 없어 앱에서 직접 열 수 없다.

## 구글 캘린더
저장할 때마다 바로 반영되고, 매일 04:17(한국 시간)에 `gcalDailyResync`가 전체를 다시 맞춘다. minb → 구글 한 방향이며, 구글에서 직접 고치거나 지운 일정은 minb에서 그 일정이 바뀌기 전까지 되돌리지 않는다.

## 배포
함수는 `main` 푸시로 배포되지 않는다. 함수를 먼저 올리고 `main`에 반영한다.

```sh
firebase deploy --only functions:agentApi,functions:agentKeyCreate,functions:agentKeyList,functions:agentKeyRevoke,functions:gcalDailyResync
```

## 테스트
Firestore 에뮬레이터를 `127.0.0.1:8080`에 `firestore.rules`와 함께 띄우고 `MINB_SDK=<firebase-admin@13.10.0 설치 폴더> node tests/agent-api.cjs`.
