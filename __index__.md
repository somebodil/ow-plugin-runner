---
type: meta
---

## 규칙

- 모든 Obsidian 버전과의 약속은 `COMPATIBILITY.md`: 먼저 읽고, 고치면 가장 옛 버전과 `latest`에서 e2e (`OBSIDIAN_VERSION`으로 고름, Linux. 시간 탓으로 보이는 실패는 다른 Obsidian을 끄고 한 번 더). 지원을 끊는 버전은 묻고 정함.
- npm에 올리는 tgz (GitHub 릴리스 없음): 새로 clone한 폴더에서 `npm ci` 뒤 `npm pack`, `node bin/owpr.js --version`이 올릴 버전인지 확인.

## 목록

- `src/`: 프로그램 코드와 단위 테스트 (명령줄 인자, Obsidian 받기·띄우기, 공식 CLI 부르기, 플러그인, 시험용 vault, 실행).
- `bin/`: 명령 `owpr`의 입구 (`owpr.js`).
- `test/`: 진짜 Obsidian 안의 시험 (`e2e.ts`, 시험 플러그인 `fixtures/`).
- `action.yml`: GitHub Action.
- `COMPATIBILITY.md`: Obsidian 버전 표와 하위호환을 지키는 방법.
- `README.md`, `LICENSE`.
- `package.json`, `package-lock.json`, `tsconfig.json`, `tsconfig.build.json`: 빌드·검사 설정.
