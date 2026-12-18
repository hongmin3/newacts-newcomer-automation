# 변경 정책

이 저장소는 원본 Apps Script 스냅샷을 보존하면서 개선본을 안전하게 검증하기 위한 정책을 따른다. 아래 규칙은 `README.md`의 "변경 정책"과 `docs/enhanced-architecture.md`의 운영 전환 절차를 정제한 것이다. 원본 문서(`README.md`, `docs/`)가 항상 1차 근거이며, 이 파일은 요약 참조용이다.

## 코드 수정과 운영 반영의 승인 범위
<!-- akela: id=change-and-deploy-approval scope=policy-change,production-cutover tier=must -->

- `.gs` 소스는 요청받은 범위에서 AI가 고칠 수 있다. 사양, 시험, 구현 순서를 따른다.
- 검증을 통과하면 커밋하고 push한다(`AGENTS.md`).
- 운영 배포, 운영 메일 발송, 운영 시트 값 수정, 예약 실행 설치·삭제는 사용자가 명시적으로 승인한 범위에서만 한다.

## 테스트 메일은 반드시 1인에게만 발송
<!-- akela: id=test-email-single-recipient scope=policy-change,production-cutover tier=must -->

- 테스트 전용 함수(`runEducationTest`, `runNewcomerNotificationTest`, `runRegistrationMaintenanceTest`, `runRegistrationReportingTest`, `runIntensiveTrainingTest` 등)는 메일 수신자를 설정된 테스트 수신자 한 명으로 강제해야 한다(REQ-MAIL-001).
- 설정 객체의 `mode: 'TEST'`일 때 두 명 이상의 수신자를 지정하면 오류로 중단되도록 되어 있다. 이 안전장치를 우회하거나 제거하지 않는다.
- 운영 수신자(관리자, 군 담당자 등 실제 교인 연락처)로 테스트 메일을 보내지 않는다.

## 개인정보 포함 테스트 데이터는 커밋 금지
<!-- akela: id=no-pii-in-commits scope=policy-change tier=must -->

- 교인 명단, 전화번호, 실제 수신자 이메일 등 개인정보가 담긴 테스트 데이터나 실행 로그를 저장소(`git`)에 커밋하지 않는다.
- knowledge 파일을 포함한 모든 문서화 작업에서도 실제 교인 개인정보를 knowledge에 포함하지 않는다.

## active / mode 값은 승인 없이 바꾸지 않는다
<!-- akela: id=active-mode-flag-checklist scope=policy-change,production-cutover tier=must -->

교육·등록 설정 객체의 두 값으로 안전 모드를 제어한다(SPEC 8절).

- `active`: `false`이면 예약 실행 진입 함수가 아무 작업도 하지 않고 종료한다.
- `mode: 'TEST'`: 메일을 설정된 테스트 수신자 한 명에게만 보낸다.
- `mode: 'PRODUCTION'`: 운영 수신자에게 보낸다.

두 프로젝트는 `active: true`, `mode: 'PRODUCTION'`으로 운영 중이다. 코드를 고치거나 배포할 때 두 값을 그대로 둔다. 바꿔야 하면 먼저 사용자의 승인을 받는다.
