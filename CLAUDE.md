# CLAUDE.md — minb-app (spanish-study)

웹(claude.ai/code)·맥북·맥미니 어디서 작업하든 같은 규칙을 읽도록 저장소에 둔다. 이 저장소는 **공개**이므로 개인정보·비밀값을 이 파일이나 코드에 넣지 않는다.

## 답변 규칙
- 사용자에게 보이는 글(답변, 표, 요약, 진행 안내, PR 설명)은 예외 없이 한국어로 쓴다. 명령어·경로·코드만 원문.
- 확인하지 못한 것은 추측하지 말고 '미검증'이라고 밝힌다.

## 작업 완료 기준 (AGENTS.md)
@AGENTS.md

## 배포
- `main`에 푸시하면 Vercel이 운영(minb87.vercel.app)에 자동 배포한다. iOS 앱(Capacitor, `ios-app/`)은 이 주소를 불러오므로 웹 변경에 앱 재빌드가 필요 없다.
- 그래서 `main` 푸시 = 운영 배포다. 작업은 브랜치에서 하고, `main` 반영은 사용자 확인 뒤에만 한다.
- 디자인 규칙은 `DESIGN.md`를 따른다.

## AI 일정 API (agentApi)
- 안내는 `docs/agent-api.md`. 서버는 `functions/agent-api.js`·`agent-schedule.js`, 연결 도구는 `mcp/`.
- 할 일의 저장 모양(`js/day-months.js`, `js/todo-editor.js`)을 바꾸면 `functions/agent-schedule.js`와 `tests/agent-api.cjs`도 함께 고친다.
- Firebase 함수는 `main` 푸시로 배포되지 않는다. `firebase deploy --only functions:<이름>`으로 바뀐 함수만 올린다.
- Firestore 에뮬레이터로 시험할 때는 `--rules firestore.rules`를 꼭 넣는다. 빼면 기존 규칙 테스트 3개가 실패한다.
- `tests/home-visual.cjs`는 기준 이미지가 오래돼 변경 전 코드에서도 3개가 실패한다(54/57). 이 3개는 이번 변경 탓으로 보지 않는다.
