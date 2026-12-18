# 뉴액츠 새가족·교육 통합 자동화

뉴액츠 새가족 등록, 교육 출석, 집중교육 신청, 수료 현황, 문자공지 명단과 알림 설정을 관리하는 Google Apps Script 소스 저장소입니다.

저장소와 운영 Apps Script는 `scripts/apps-script.mjs`로 직접 비교·반영합니다. `npm run diff`가 "모든 프로젝트가 운영과 동일합니다"를 출력하면 저장소 코드가 곧 운영 코드입니다.

```bash
npm test          # 로컬 정적·단위 검증
npm run diff      # 운영 ↔ 저장소 차이 확인
npm run push      # 저장소 코드를 운영에 반영
```

군·팀 개편은 [군·팀 설정 운영 안내](docs/org-settings.md)에서 최초 연결과 회기 전환 순서를 확인하세요.
팀별 예배는 같은 설정 파일의 **군·팀 설정**에서 4부·5부를 선택하고 미리보기에서 적용합니다.
교육, 문자공지, 수료, 등록 유지관리와 온라인 등록 공지 수신자, 문자공지 임원 번호는 **뉴액츠 군·팀 설정**의 **새가족 알림 관리**에서 바꿀 수 있습니다. 같은 파일의 **알림 관리 사용법** 탭과 [운영 안내](docs/mail-routing.md)에서 각 입력란이 어느 메일에 쓰이는지 확인할 수 있습니다.

## NEWACTS 기본 문서

[HTML 기본 양식](docs/templates/newacts-document.html)을 브라우저에서 열면 NEWACTS 로고와 제목·요약·표·안내 영역을 갖춘 문서를 사용할 수 있습니다. 이 프로젝트에서 문서 작성을 요청하면 먼저 텍스트 구성안을 보여 드리고, 승인 후 이 양식으로 휴대폰에서 읽기 편한 HTML을 만듭니다. [사용 방법](docs/templates/README.md)에 따라 내용을 바꿉니다.

## Mac 정착률 앱

Apple Silicon Mac에서 `새가족 정착률.app`을 열면 새가족 출결과 군별 출석률·최근 3개월 정착 현황을 갱신합니다.
최초 인증과 실행 안내는 [정착률 자동화 빠른 시작](settlement-automation/README.md#mac-빠른-시작)을 확인하세요.
보고서는 화면에서 확인한 뒤 선택하여 보내며, 앱 실행만으로 메일을 발송하지 않습니다.

## 디모데 교인 조회

디모데에서 교인의 소속과 등록일을 브라우저 없이 읽는다. 예: 장년부에서 넘어온 사람의 현재 군·팀과 등록일 확인.

1. 처음 한 번, 터미널에서 계정과 암호를 Mac 키체인에 저장한다. `-w` 뒤에는 아무것도 쓰지 않고 엔터를 누른 뒤 암호를 입력한다.

   ```bash
   security add-generic-password -s kr.newacts.settlement -a <디모데 계정> -U -w
   ```

2. 이름이나 전화번호로 검색한다. 장년·새가족까지 찾으려면 `--all-states`를 붙인다.

   ```bash
   python3 -I settlement-automation/dimode_lookup.py search --name 홍길동 --all-states
   ```

3. 결과는 화면에 JSON으로 나온다. 개인정보가 있으니 저장소에 파일로 남기지 않는다. 원본 명단과 같은 사람인지 판정하는 `match` 명령과 판정 규칙은 [사양](specs/dimode-lookup.md)에 있다.

디모데 교적은 읽기만 한다. 로그인에 실패하면 계정 잠김을 막기 위해 다시 시도하지 않는다.

## 한눈에 보는 자동화

| 자동화 | 실행 함수 | 일정/방식 | 주요 기능 | 코드 위치 |
|---|---|---|---|---|
| 교육 출석 입력 웹앱 | `doGet`, `searchUser`, `submitAttendance` | 웹앱에서 수시 실행 | 이름·전화번호 확인 후 교육 주차 출석 응답을 시트 **2행에 최신순으로** 저장 | `attendance-webapp/` |
| 등록 명단 유지관리 | `runRegistrationMaintenanceTrigger` (`runAllAutomationTrigger`도 같은 실행) | 매주 월요일 08:00~09:00 | 교육 출석 기준 등록정보 자동 보정, 군 현황판·하반기 방문 명단·행사 집계 갱신, 결과 메일 | `registration-project/등록새가족-군현황 자동 배치.gs` |
| 교육 수료현황·주간 메일 | `runSystem` → `runRegistrationReportingTrigger` | 매주 금요일 11:00~12:00 | 등록 명단과 교육 출석 결합, 수료현황 재작성, 전체·군별 주간 메일 | `registration-project/등록 새가족 새가족교육 수료현황 자동화.gs` |
| 교육 출석 반영 | `main` → `processPendingAttendanceTrigger` | 매주 화요일 17:00~18:00 | 새 설문 응답을 **타임스탬프 커서** 기준으로 증분 반영하고 상세 결과 메일 | `education-project/교육 출석 현황 업데이트.gs` |
| 교육 문자공지 명단 | `sendNewcomerNotifications` → `sendNewcomerNotificationsTrigger` | 매주 토요일 08:00~09:00 | 교육 진행 중·미진행 명단과 문자 발송용 번호를 메일로 전송 | `education-project/문자 명단 리스트.gs` |
| 집중교육 신청 접수 | `onFormSubmitHandler` | Form 제출 즉시 | 군→팀 분기 신청, 전화번호 정규화, 관리자·공개 명단 동기화 | `intensive-training-application/` |
| 집중교육 출석 반영 | 시트 메뉴 `집중교육 → 참석 명단 반영` | 필요할 때 한 번 선택 | `26년 집중교육`에서 `0`·`o`·`O`로 표시한 참석자를 일반 교육 출석 현황에 반영 | `education-project/집중교육 출석 현황 업데이트.gs` |
| 상반기 결산 생성 | `generateSettlementReport` | 필요할 때 수동 실행 | 등록 자료를 기준으로 상반기 결산 집계표 갱신 | `registration-project/제목 없음.gs` |
| 정착률 계산·월간 메일 | `run_monthly.ps1` → `main.py --monthly` (Python) | Windows 작업 스케줄러 매주 화요일 09:00, 실제 조회·메일은 마지막 화요일만 | 디모데 주일 출결로 새가족 정착률을 계산해 `정착률` 탭을 갱신하고 월간 메일 발송 | `settlement-automation/` |

트리거 시간은 Apps Script가 지정 시간대 안에서 선택해 실행하므로 정확히 정각에 시작되지 않을 수 있습니다. 확인 당시 트리거 상세는 [`docs/current-triggers.md`](docs/current-triggers.md)에 있습니다.

### 하반기 방문 새가족 관리

2027년 1월 1일부터 등록한 새가족을 `하반기 방문 새가족`에 반영합니다. 같은 이름·전화번호로 이미 방문 기록이 있으면 등록여부만 `O`로 표시하고, 처음이면 명단 끝에 추가합니다. 전화번호나 이름이 겹치면 담당자가 확인하도록 메일에 남깁니다.

- 행사 집계(선방문·행사 당일): 2027 행사 날짜가 정해지기 전이라 꺼 두었습니다. R:T 칸은 비어 있고 문화행축 건수만 메일에 나옵니다. 날짜가 정해지면 코드의 `VISITOR_CAMPAIGN`에서 켭니다.
- 기존 월요일 실행에서 자동 반영·집계·메일이 함께 처리됩니다. 수신자는 기존 한 명입니다.
- 시트의 `⛪ 새가족 자동화 시스템` 메뉴는 `지금 반영하기`, `미리보기·검토 목록`, `방문 관리 기간 설정` 세 개입니다. 두 반영·미리보기 메뉴는 사람이 확인할 줄을 `검토 필요` 시트에 사유·해결 방법과 함께 모읍니다.
- 탭 역할·메뉴·입력 규칙·검토 사유별 해결 방법은 시트의 `사용법` 탭에 있습니다. 편집기 함수 `rebuildUsageGuideSheet`로 다시 만듭니다.
- 종료일은 미정으로 운영합니다. 끝낼 때 `방문 관리 기간 설정`에 마감일을 입력합니다. 그날까지의 늦은 등록 입력은 계속 반영되며 시트를 지우지 않습니다.
- 운영 반영 여부와 확인 결과는 [progress.md](progress.md), 상세 절차와 영향 범위는 [방문 관리 안내](docs/visitor-management.md)에 있습니다.

## 프로젝트와 데이터 흐름

```text
출석 웹앱
  └─ 2026년 새가족교육 출석 (응답) / 설문지 응답 시트1   ← 최신 응답이 2행
       │  화: 교육 출석 증분 반영 (타임스탬프 커서)
       ▼
뉴액츠 새가족부 교육관리
  ├─ 교육 출석 현황   ← 최근 활동순 정렬
  ├─ 26년 집중교육
  └─ 자동화 로그 (숨김)
       │  금: 등록 명단과 결합
       ▼
2026년 뉴액츠 청년부 등록 새가족 현황
  ├─ 등록 새가족       ← 월: 교육 출석 기준 자동 보정
  ├─ 등록 새가족 군 현황   (14열 · 1~2행 머리글 / 3행 합계 / 4행부터 명단)
  ├─ 하반기 방문 새가족 (기간 내 등록자 반영)
  ├─ 상반기 방문 새가족 (보관)
  ├─ 새가족교육 수료현황
  ├─ 상반기 결산
  ├─ 자동화 로그 (숨김)
  └─ 수료 자동화 로그 (숨김)

토요일 문자공지 명단
  ├─ 교육 출석 현황에서 교육 진행 중 대상 조회
  └─ 새가족교육 수료현황에서 교육 미진행 대상 조회
       └─ 운영 수신자 5명에게 메일 발송
```

연결 구조와 데이터 기준에 관한 추가 설명은 [`docs/current-architecture.md`](docs/current-architecture.md), 안전장치와 처리 규칙은 [`docs/enhanced-architecture.md`](docs/enhanced-architecture.md)를 참고하세요.

집중교육 신청 Form 제출이 완료되면 신청자 현황은 [공개 확인 시트](https://docs.google.com/spreadsheets/d/1dZbp9oHvcWEuWrDhATK3obLC_8rUb_M1jzH9UC8tOM0/edit)에서 확인하면 됩니다. 공개 명단에는 전화번호가 포함되지 않습니다.

## 디렉터리 안내

### `attendance-webapp/`

- `Code.gs`: 웹앱 화면 제공, 사용자 검색, 입력값 검증, 출석 응답 저장
- `Index.html`: 이름·전화번호 검색과 주차 선택 화면
- `appsscript.json`: 시간대, 웹앱 접근 권한(`ANYONE_ANONYMOUS`, `USER_DEPLOYING`)
- 연결 대상: `2026년 새가족교육 출석 (응답)`
- 스크립트 ID: `1JPi6GfNS1UR_iWic0h9yZRr-NhEYnxAV_l-YM7_huZwVceBhnDX7m5s6`

웹앱은 이름과 전화번호를 함께 확인하고, 1~4주차만 허용하며, 직전 주차 다음 주차만 접수합니다. 신규 응답은 `insertAttendanceNewestFirst_`가 **헤더 바로 아래 2행에 삽입**합니다. 기존 응답을 한 번에 최신순으로 정렬하려면 `sortAttendanceSourceNewestFirst`를 1회 실행합니다.

push는 기본으로 Git HEAD와 운영 원본을 비교합니다. 운영에서 직접 수정한 코드가 있으면 중단합니다. 먼저 diff와 운영 원본을 확인해 저장소에 반영한 뒤, 검토한 기준 커밋을 `--base <커밋>`으로 지정합니다. 운영 원본·배포 정보는 저장소 밖 개인 설정의 backups 폴더에 보관하며, 쓰기 직전과 직후 원본을 다시 읽습니다.

웹앱은 버전 고정 배포이므로 코드만 반영해서는 사용자 화면이 바뀌지 않습니다. `npm run deploy` 대신 아래 명령으로 새 버전을 만들고 기존 URL에 연결합니다.

```bash
node scripts/apps-script.mjs deploy attendance-webapp --deployment-id <확인한_배포_ID> --description "변경 요약"
```

### `education-project/`

- `교육 출석 현황 업데이트.gs`: 공통 설정, 새 응답 증분 처리, 메일 안전장치, 숨김 로그, 공통 유틸리티
- `문자 명단 리스트.gs`: 토요일 문자공지 대상 조회와 HTML 메일 작성
- `집중교육 출석 현황 업데이트.gs`: 집중교육 결과 병합
- 연결 대상: `뉴액츠 새가족부 교육관리`
- 스크립트 ID: `1FkpwxV8uFORcOMqTO19rrMB2ifEfFAmK7aXu1pI8p5eT0_HMX-o4brJc`

`문자 명단 리스트.gs`는 같은 프로젝트의 `sendEducationEmail_`, 잠금, 전화번호·날짜 유틸리티를 사용하므로 세 파일을 한 Apps Script 프로젝트에 함께 두어야 합니다. 운영 수신자는 `EDUCATION_AUTOMATION.productionRecipients` 한 곳에서만 관리합니다.

### `registration-project/`

- `등록새가족-군현황 자동 배치.gs`: 등록 자동화 설정, 교육 출석 기준 자동 보정, 군 현황판, 숨김 로그, 공통 함수
- `하반기 방문 관리.gs`: 방문 명단 반영, 기간 마감, 행사 집계, 방문 결과 메일 본문
  - 군 목록은 `REGISTRATION_AUTOMATION.groups` 한 곳에서만 정의합니다. 현황판 열 순서·열 수·군 표기 정규화가 모두 여기서 파생되므로 열 번호를 손으로 세지 않습니다. **군은 회기마다 바뀝니다 — 바꾸는 절차는 `SPEC.md` 8.1에 있습니다.**
- `등록 새가족 새가족교육 수료현황 자동화.gs`: 수료현황 동기화 및 전체·군별 메일
- `제목 없음.gs`: 상반기 결산 집계. Apps Script 파일명도 현재 동일하게 유지해야 관리가 쉽습니다.
- 연결 대상: `2026년 뉴액츠 청년부 등록 새가족 현황`
- 스크립트 ID: `1ZUvqTsXt0HwODX0Byi7GYWnNa75uTJ0ViKxP2vBUYl7KyM9-VriLQjK9`

등록 프로젝트 파일들은 `REGISTRATION_AUTOMATION` 설정과 공통 잠금·메일·형식 변환 함수를 공유하므로 한 Apps Script 프로젝트에 함께 배치합니다.

### `intensive-training-application/`

- `Code.gs`: Form·관리자 시트·공개 확인 시트·제출 트리거 일괄 설치 및 실시간 동기화
- `README.md`: [운영 Form과 공개 확인 시트](intensive-training-application/README.md), 재설치, 보안 구조, 실제 검증 기록
- 스크립트 ID: `1CRE913FQ73aVI2D2ol03-7vUAMJLIiD2-f64L2YL0fqHayAmSG_3ceZy`

이 프로젝트는 기존 교육관리 Spreadsheet와 코드를 공유하지 않는 독립 Apps Script 프로젝트입니다. `setupSystem()`은 비공개 시스템 폴더에 Form 1개와 Spreadsheet 2개를 만들고 공개 확인 시트만 링크 뷰어로 공유합니다.

### `settlement-automation/`

- 새가족 정착률 자동화입니다. Apps Script가 아니라 이 PC의 Python(Playwright)이 디모데 웹 화면 출결을 읽습니다.
- 설치·실행·인증 파일·예약 작업은 [settlement-automation/README.md](settlement-automation/README.md)에 있습니다.
- 가상환경(`.venv`)과 인증 파일(`config.py`, `credentials.json`, `token.json`), 실행 결과(`output/`)는 그 폴더에 두고 저장소에는 올리지 않습니다.

### `scripts/`, `docs/`, `tests/`

- `scripts/apps-script.mjs`: 운영 ↔ 저장소 `diff` / `pull` / `push` / `deploy`
- `scripts/apps-script-projects.json`에는 운영 Apps Script 프로젝트의 script ID를 모아 둡니다.
- `scripts/run-tests.mjs`: `tests/*.test.js` 일괄 실행
- `docs/current-triggers.md`: 운영 트리거와 수동 함수
- `docs/current-architecture.md`: 시트 간 데이터 흐름
- `docs/enhanced-architecture.md`: 안전 모드, 증분 처리, 검토 규칙
- `docs/attendance-webapp-hardening.md`: 웹앱 보강 내용
- `docs/test-results-2026-08-12.md`: 운영 전 검증 기록
- `docs/settlement-monthly-email-analysis.md`: 정착률/월간 메일 분석 자료

## 실패 복구와 운영 상태

교육 편집기에서 `previewEducationOperationalHealth`를 실행하면 반영 예정 건수와 마지막 반영 시각·대기 보고·미해결 검토 수를 확인합니다. 시트·속성·메일은 바꾸지 않습니다. 출석 처리와 보고 발송은 별도로 기록하며, 다음 정기 실행은 새 응답이 없어도 대기 보고를 재시도합니다. 메일 접수 직후 실행이 끊겼다면 같은 보고가 다시 도착할 수 있습니다.

교육 파일의 숨김 `교육 검토 목록`에 남은 응답은 원본에서 수정한 뒤 `previewEducationReviewReprocessing`으로 확인하고 `reprocessEducationReviews`로 해당 응답만 반영합니다. 현재 군·팀과 기존 출석은 보존하고 커서를 되돌리지 않습니다. 재처리는 메일을 보내지 않으며 보고는 다음 정기 실행에 포함됩니다. 같은 제출 시각의 응답이 여럿이면 담당자 확인이 필요합니다. 이 목록은 개선 반영 후 실행한 건부터 기록합니다.

집중교육 신청 편집기에서는 `getIntensiveApplicationStatus`로 처리 대기 수를 확인합니다. 실패 원인을 고친 뒤 `retryPendingIntensiveApplications`로 이어갑니다. 이미 기록한 행은 추가하지 않으며, 예약한 행에 다른 내용이 있으면 중단합니다. 숨김 처리 기록은 직접 정렬·수정하지 않습니다. 실제 제출이 다른 중복 신청은 기존처럼 중복 의심으로 남습니다.

선택한 웹앱을 이전 버전으로 되돌릴 때는 `node scripts/apps-script.mjs deploy attendance-webapp --deployment-id <확인한_배포_ID> --version <이전_버전>`을 사용합니다. 코드 원본을 되돌려야 하는 프로젝트는 개인 백업과 diff로 원본을 먼저 복구·검토합니다. 교육·신청 제출 트리거는 Head 코드를 사용하므로 push 후 별도 웹앱 배포가 필요하지 않습니다.

## 운영 메일

### 예약 실행이 멈췄을 때

등록·교육·온라인 등록의 예약 실행은 서로의 마지막 성공 시각을 확인합니다. 예정보다 늦은 실행이 있을 때만 등록 유지관리 결과를 받는 한 명에게 `[새가족 자동화] ⚠ 예약 실행 확인 필요` 메일을 보냅니다. 계속 멈춰 있으면 7일마다 한 번 알립니다(REQ-WATCH-001).

### 월요일 08:00 — 등록 유지관리 (`runAllAutomationTrigger`)

수신자는 **1명**입니다. 기존 방식에서는 `운영 연락처` 탭의 테스트 수신자를 쓰고, 탭이 연결되지 않았다면 `REGISTRATION_AUTOMATION.testRecipient`를 씁니다. 유지관리 메일에 포함된 군 배정 필요와 방문 결과도 같은 사람이 받습니다. 운영 수신자를 따로 지정하려면 [메일 수신 설정](docs/mail-routing.md)에서 등록 유지관리 결과를 바꿉니다.

- 보내는 때: 검토할 건, 군을 정해 줄 `스스로` 등록자, 방문 동기화 실패, 인원 불일치 중 하나라도 있을 때입니다(REQ-MAIL-002).
- 제목: `[새가족 자동화] 정기 실행 | 자동 수정 N건 · 스스로/미배정 K명 · 검토 M건 · 방문 추가 A건 · 등록 표시 B건`
- 내용: 등록정보 자동 보정 요약(등록자·매칭·미매칭·자동수정·수동수정 보호·검토) → 자동수정 상세(행/이름/항목/기존값→교육 최신값/판단 근거) → 군 현황판 결과 → **스스로 등록·군 미배정 명단** → 하반기 방문 반영·관리 기간·행사 집계 → 검토 필요 상세 → 시트 링크
- 스스로 등록·군 미배정 명단은 담당자가 직접 군을 정해 줘야 하는 사람만 모은 표입니다. 등록 시트 행 번호가 있어 그 행을 바로 찾아 고칠 수 있습니다(REQ-REG-003).

### 화요일 17:00 — 교육 출석 반영 (`main`)

사람이 확인할 검토 건이 있을 때만 보냅니다. 수신자는 새가족 알림 관리에서 정합니다. 제목에 신규·출석·중복·검토 건수가 들어가고, 본문에는 신규 추가 / 출석 반영 / 중복 / 군·팀 최신화 / 검토 필요를 각각 표로 정리합니다.

등록 보정 상태는 이름·등록일로 구분하므로 명단 정렬과 번호 재부여 후에도 수동 수정 보호가 이어집니다. 같은 식별값이 중복되거나 기존 상태의 소유자를 확인할 수 없으면 자동 수정하지 않고 검토 내역으로 보고합니다. 이 경우 담당자가 이름·등록일·전화번호를 확인해야 합니다.

편집기를 열지 않고 REST 명령으로 운영 미리보기를 실행할 수 있습니다. `npm run preview -- registration doctor`로 전용 인증·배포를 확인하고, `maintenance` 또는 `reporting`으로 미리보기를 요청합니다. 본인 전용 실행 API와 전용 인증으로 두 명령의 운영 실행을 확인했습니다. OAuth 앱은 프로덕션으로 게시했고 새 인증을 연결해 테스트 상태의 7일 재인증 제한을 해소했습니다. 접근 철회·계정 정책 변경 등으로 인증이 만료되면 다시 연결해야 합니다. [최초 설정과 현재 상태](docs/rest-preview.md)를 참고하세요.

Apps Script 편집기에서도 운영 미리보기인 `previewRegistrationMaintenance`와 `previewRegistrationReporting`을 실행합니다. 로그에는 상세 명단 대신 집계가 표시됩니다. 메일 없는 실제 실행은 등록 보정만 하는 `applyRegistrationCorrectionsNow`, 수료현황만 갱신하는 `syncNewFamilyData`입니다. 실제 실행은 담당자가 요청한 범위에서만 합니다.

REST 실행에는 본인 전용 실행 API 배포와 같은 Cloud 프로젝트의 전용 OAuth 인증이 필요합니다([Google 실행 API 안내](https://developers.google.com/apps-script/api/how-tos/execute)). 편집기를 사용할 때 새로고침은 브라우저 도구 막대 버튼으로 하고, 실행 전 선택 함수와 미저장 변경 없음 상태를 확인합니다.

### 금요일 11:00 — 수료현황·주간 통계 (`runSystem`)

관리자에게 전체 통계, 군별 담당자에게 각 군 통계가 갑니다. 받는 사람은 새가족 알림 관리에서 정합니다.

메일 위쪽에 명단 전체에서 몇 명을 빼고 계산했는지 적습니다. 군별 보고를 보내지 못한 군과 교육 기록을 찾지 못한 건수도 전체 메일에서 확인할 수 있습니다.

2027년 수료 통계는 2026년 12월 20일 수료자부터 집계합니다. 메일의 수료·진행 중·미시작 명단은 팀 이름 가나다순으로 표시합니다.

### 토요일 08:00 — 문자공지 명단 (`sendNewcomerNotifications`)

제목은 `[뉴액츠 새가족부] 금주 새가족 교육 문자공지 명단 (날짜)`이고 수신자마다 한 통씩 보냅니다.

운영 수신자 주소의 기본값은 `EDUCATION_AUTOMATION.productionRecipients` 설정 객체 한 곳에 둡니다(REQ-MAIL-001).
설정 파일의 `운영 연락처` 탭이 연결되면 관리자 메일·테스트 수신자·임원 번호를 그 탭에서 바꿉니다([운영 안내](docs/org-settings.md#운영-연락처)).

대상자 선정 기준:

- 조회 기간: 최근 15주. 단, `2025-11-02` 이전은 조회하지 않음
- 교육 진행 중: 교육 출석 현황에 있으며 4주차를 완료하지 않았고 문자 제외 표시가 없는 사람
- 교육 미진행: 수료현황에 등록됐지만 1주차를 시작하지 않았고 문자 제외 표시가 없는 사람
- 문자 번호 목록: 중복 번호 제거 후 임원 번호를 포함하며 20명 단위 구분선 제공

## 운영 설정과 안전장치

교육과 등록 프로젝트의 공통 설정은 각각 `EDUCATION_AUTOMATION`, `REGISTRATION_AUTOMATION`에 있습니다.

- `active: true`: 정기 트리거가 실제 작업을 수행 / `active: false`: 진입해도 작업하지 않고 종료
- `mode: 'PRODUCTION'`: 운영 수신자에게 메일 발송 / `mode: 'TEST'`: 테스트 수신자 한 명에게만 발송
- `forceTestRecipient`: **현재 모드와 무관하게** 테스트 수신자 한 명으로 고정하고 제목에 `[TEST]`를 붙입니다. 아래 테스트 함수들이 이 옵션을 켭니다.
- `LockService`: 동시에 실행된 작업이 같은 시트를 중복 수정하지 않도록 차단
- 교육 응답 커서: `EDUCATION_LAST_RESPONSE_AT`(타임스탬프) 이후의 새 응답만 처리. 과거 행 번호 커서 `EDUCATION_LAST_RESPONSE_ROW`는 자동으로 이전됩니다.
- 등록정보 자동 보정: **군·팀·전화번호만** 자동으로 고칩니다. 이름이 교육 출석과 다르면 고치지 않고 검토 내역으로 보고합니다. 자동 수정한 값을 스크립트 속성에 기록해 두고, 사람이 그 값을 다시 고치면 이후 자동 수정 대상에서 **보호**합니다.
- 데이터 보존: 출석 원본·실행 로그·보정 상태를 자동으로 삭제하지 않습니다. 정리 기준이 필요해지면 코드보다 사양을 먼저 정합니다.

### 테스트 함수 (운영 발송 없음)

| 함수 | 동작 |
|---|---|
| `runEducationTest` | 직전 일요일 응답을 미리보기로 처리하고 테스트 수신자 1명에게만 발송 |
| `runNewcomerNotificationTest` | 문자공지 메일을 테스트 수신자 1명에게만 발송 |
| `runRegistrationMaintenanceTest` | 시트 변경 없이 등록 유지관리 결과를 테스트 수신자 1명에게만 발송. **시트 메뉴에는 없으며 Apps Script 편집기에서 실행한다** |
| `runRegistrationReportingTest` | 시트 변경 없이 수료 리포트를 테스트 수신자 1명에게 1통만 발송 |

이 함수들은 모두 `mode`를 `TEST`로 바꾸지 않아도 안전합니다. 예전에는 이름과 달리 운영 수신자 전체에게 실제 메일이 나갔습니다.

### 승인 후 실제 반영 (메일 없음, 시트 변경)

| 함수 | 동작 |
|---|---|
| `applyIntensiveTrainingNow` | 집중교육 참석자를 교육 출석 현황에 실제 반영. 먼저 `previewIntensiveTraining`으로 확인 |
| `applyIntensiveTrainingFromMenu` | 시트 메뉴에서 실제 반영을 실행하고 추가·갱신·검토 필요 건수를 알림창으로 표시 |
| `generateSettlementReport` | 상반기 결산 시트를 다시 계산. 먼저 `previewSettlementReport`으로 확인 |
| `syncIntensiveTraining` | 활성 상태에서 집중교육 반영을 실행하는 정식 경로(위와 같은 작업) |

### 자동화 로그 (숨김 시트)

실행 결과는 아래 시트에 최신순으로 쌓이며 **항상 숨김 상태**로 유지됩니다. 운영 화면에는 보이지 않고, 확인이 필요하면 스프레드시트 메뉴의 `보기 → 숨겨진 시트`에서 엽니다.

| 스프레드시트 | 시트 | 기록 내용 |
|---|---|---|
| 뉴액츠 새가족부 교육관리 | `자동화 로그` | 실행시각·함수·모드·확인·추가·갱신·중복·정보변경·검토필요 |
| 2026년 뉴액츠 청년부 등록 새가족 현황 | `자동화 로그` | 실행시각·함수·모드·자동보정·수동보호·보정검토·현황인원·현황출력행·현황검토 |
| 2026년 뉴액츠 청년부 등록 새가족 현황 | `수료 자동화 로그` | 실행시각·모드·등록·매칭·미매칭·중복·불일치·출력행 |

## 배포 방법

```bash
npm run diff                  # 운영과 무엇이 다른지 먼저 확인
npm test                      # 로컬 검증
npm run push                  # 등록된 프로젝트 전체 반영
node scripts/apps-script.mjs push education      # 한 프로젝트만 반영
node scripts/apps-script.mjs pull                # 운영 코드를 저장소로 되돌림
```

- 인증은 clasp가 저장한 `~/.clasprc.json`의 refresh token을 재사용합니다. 토큰이 없으면 `clasp login`을 한 번 실행하세요.
- `push`는 해당 프로젝트의 **파일 전체를 교체**합니다. 실행 전 `npm run diff`로 확인하고, 반영 후에는 도구가 다시 읽어 일치를 자동 검증합니다.
- 트리거는 코드 반영으로 바뀌지 않습니다. 함수명을 바꾸면 Apps Script 트리거 화면에서 직접 수정해야 합니다.
- 처음 설치하는 교육 프로젝트라면 `initializeEducationCursor`를 한 번 실행해 기준 시각을 저장합니다.
- 웹앱은 코드 반영 후 `deploy` 명령으로 새 버전을 만들어야 사용자 화면에 적용됩니다.

## 수동 실행 순서

변경 전에 가능한 경우 아래 미리보기 함수를 먼저 사용합니다.

| 목적 | 미리보기/안전 확인 | 실제 실행 |
|---|---|---|
| 새 교육 응답 반영 | `previewPendingAttendance`, `previewEducationDetailedReport` | `processPendingAttendanceTrigger` |
| 집중교육 병합 | `previewIntensiveTraining` | 시트 메뉴 `집중교육 → 참석 명단 반영` 또는 `applyIntensiveTrainingNow` (메일 없음, 시트 변경) |
| 등록 보정·군 현황 갱신 | `previewRegistrationMaintenance` | `runRegistrationMaintenanceTrigger` |
| 수료현황·주간 메일 | `previewRegistrationReporting` | `runRegistrationReportingTrigger` |
| 상반기 결산 | `previewSettlementReport` | `generateSettlementReport` |
| 토요일 문자공지 메일 | `runNewcomerNotificationTest` | `sendNewcomerNotificationsTrigger` |

Apps Script 실행 로그와 숨김 `자동화 로그` 시트를 함께 확인하세요. 검토 필요 항목은 전화번호 중복, 누락, 잘못된 교육 주차, 군·팀 불일치 등을 뜻하며 자동으로 임의 수정하지 않습니다.

## 로컬 테스트

Node.js 18 이상에서 실행합니다. 별도 패키지 설치는 필요 없습니다.

```bash
npm test
```

| 파일 | 검증 내용 |
|---|---|
| `tests/attendance-webapp.test.js` | 입력 검증, 전화번호·주차 정규화, 2행 삽입 호출 순서 |
| `tests/education-automation.test.js` | 메일 수신자 안전장치, 수신자 안내 문구, 숨김 로그 시트 |
| `tests/education-notification.test.js` | 토요일 문자공지 운영 수신자 5명, 수신자 목록 단일 관리 |
| `tests/registration-automation.test.js` | 메일 안전장치, `M/d` 연도 추정, 숨김 로그, Properties 배치 호출 |
| `tests/intensive-training-application.test.js` | 군·팀 구성, 전화번호 정규화, 트리거·공유 설정, 공개 헤더 |

이 테스트는 Apps Script API를 실제 호출하지 않는 정적·단위 검증입니다. 실제 시트 권한, 트리거, 메일 도착 여부는 Apps Script에서 별도로 확인해야 합니다.

## 변경 시 체크리스트

1. 개인정보가 포함된 실제 명단이나 실행 결과를 저장소에 커밋하지 않습니다.
2. 시트 ID, 시트 이름, 열 위치를 바꾸면 이를 참조하는 모든 프로젝트를 함께 확인합니다.
3. 메일 종류별 수신자, 공통 수신자, 시험 주소와 임원 번호는 [새가족 알림 관리](docs/mail-routing.md)에서 미리보고 적용합니다.
4. 미리보기 → 테스트 함수 → 운영 실행 순서로 검증합니다.
5. `npm test` → `npm run diff` → `npm run push` 순서로 반영하고, 웹앱은 새 버전까지 배포합니다.

## AI Agent Context

이 저장소는 작업별 AI 컨텍스트 관리를 위해 Akela를 사용합니다. Akela는 Apps Script Runtime Dependency가 아닙니다.

Apps Script 역할 확인은 `gas-role-lookup`, 트리거 조사는 `trigger-debug`, 변경 승인 규칙은 `policy-change`, 운영 전환 검토는 `production-cutover` 활동으로 compile합니다. 이 이름들은 `akela.json`의 활동 목록에 선언되어 있습니다.

- Knowledge: `knowledge/`
- Agent Protocol: `akela/PROTOCOL.md`
- Configuration: `akela.json`

Codex와 Claude Code는 대상 Apps Script 활동의 Knowledge만 compile한 뒤 작업하고 Evidence와 outcome을 기록합니다. `akela stats`의 후보는 `akela/CURATE.md` 절차로 검토하며, 정식 Knowledge 변경은 사람이 승인합니다.

## 행축 당일 방문·등록 명단

2026년 11월 1일 전용 빈 명단에서 전체·군별 입력을 양방향으로 연결한다. 1행 머리글 아래 2행부터 입력하며 방문과 등록은 각각 입력한다. 같은 분을 양쪽에 각각 입력하면 방문 1건·등록 1건으로 따로 센다. 보이는 명단 내용 전체를 비우면 그 카드 종류의 전체·군별 명단에서만 삭제한다. 등록경로는 네 가지 중 하나를 선택한다. 같은 종류의 명단에서 이름·전화번호가 같아도 군·팀이 다르면 두 행을 남기고 중복 경고를 표시한다. 입력·충돌·취소 복구 방법은 [행축 당일 사용 안내](event-day-workbook/README.md)를 참고한다.
