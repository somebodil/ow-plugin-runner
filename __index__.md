---
type: meta
---

ow-plugin-runner(명령 `owpr`)에서 AI가 지킬 것과 목록. 사람이 읽는 설명: `README.md`.

**Obsidian 버전 하위호환 유지 (항상).** 약속한 가장 옛 버전부터 최신까지 모두 동작, 어떤 수정도 버전을 빠뜨리지 않음.

- 고치기 전: `COMPATIBILITY.md` (버전 표, 지키는 방법, Obsidian이 보장하지 않는 것에 기대는 자리와 없을 때의 동작).
- 코드: 버전 번호가 아니라 그 기능이 있는지(어떤 모양인지)로 가름. 보장되지 않는 것을 새로 쓰면 없을 때의 동작(다른 길, 또는 분명한 메시지와 맞는 종료 코드)을 넣고 `COMPATIBILITY.md`의 표에 더함.
- 커밋 전: `npm run check`(타입, Obsidian 없이 도는 테스트)와 `npm run e2e`(진짜 Obsidian)를, e2e는 테스트가 도는 가장 옛 버전(`COMPATIBILITY.md`. 1.12.7)과 `latest`로 (`OBSIDIAN_VERSION=<버전>`, Linux에서 돎).
    - 다른 Obsidian이 함께 돌면 시간에 기댄 테스트가 떨어질 수 있음: 혼자 돌 때 다시 실행해 판단.
- push한 뒤: GitHub Actions 확인 (`gh run list`). 매주 최신 Obsidian으로 도는 실행이 실패해 있으면 알리고 고침.
- 최신 Obsidian에서 깨지면: 옛 버전과 새 버전 모두 통과하게 고침. 테스트에서 버전이나 시험할 것을 빼서 통과시키지 않음.
- 가장 옛 버전 올리기: 사용자 결정 (묻지 않고 올리지 않음). 올리면 `COMPATIBILITY.md`에 어느 버전이 왜 빠졌는지 적음.

- Node.js가 TypeScript를 그대로 돌림: 작업 중에는 빌드 없음 (패키지의 JavaScript는 pack·install 때 빌드).
- npm에 올리는 tgz (릴리스 없음): 이 리포를 새로 clone한 폴더에서 `npm ci` 뒤 `npm pack`. `node bin/owpr.js --version`이 올릴 버전인지 확인.
- 동작을 바꾸면 README의 그 설명과 「What it rests on」, 「What was tried」를 맞춤.

목록:

- `src/`: 프로그램 코드와 단위 테스트 (명령줄 인자, Obsidian 받기·띄우기, 공식 CLI 부르기, 플러그인, 시험용 vault, 실행).
- `bin/`: 명령 `owpr`의 입구 (`owpr.js`).
- `test/`: 진짜 Obsidian 안의 시험 (`e2e.ts`, 시험 플러그인 `fixtures/`).
- `action.yml`: GitHub Action.
- `COMPATIBILITY.md`: Obsidian 버전 표와 하위호환을 지키는 방법.
- `README.md`, `LICENSE`.
- `package.json`, `package-lock.json`, `tsconfig.json`, `tsconfig.build.json`: 빌드·검사 설정.
