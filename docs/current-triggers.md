# 원본 설치형 트리거

2026-08-12 Apps Script 트리거 화면에서 확인한 설정입니다.

> **참고** 예약 실행이 예정된 시각에 끝나지 않으면 다른 프로젝트가 메일로 알립니다(REQ-WATCH-001). 교육·등록·온라인 등록 편집기에서 `showRunWatchStatus`를 실행하면 시트와 메일을 바꾸지 않고 마지막 성공 시각을 볼 수 있습니다. 기록은 설정 파일의 숨긴 탭 `_예약_실행_기록`에 있습니다.

> **주의** 등록 프로젝트의 두 실행은 2026-12-05에 2027 등록 파일의 새 프로젝트로 옮겼습니다(아래 이전 기록). 온라인 등록 명단의 매일 실행은 이 표에 없습니다.

| 프로젝트 | 함수 | 일정 | 실패 알림 |
|---|---|---|---|
| 등록 프로젝트 | `runAllAutomationTrigger` | 매주 월요일 08:00~09:00 | 즉시 |
| 등록 프로젝트 | `runSystem` | 매주 금요일 11:00~12:00 | 매일 |
| 교육 프로젝트 | `main` | 매주 화요일 17:00~18:00 | 즉시 |
| 교육 프로젝트 | `sendNewcomerNotifications` | 매주 토요일 08:00~09:00 | 즉시 |
| 집중교육 신청 프로젝트 | `onFormSubmitHandler` | Form이 연결된 관리자 Spreadsheet에 응답 제출 시 | 즉시 |

> 위 표는 2026-08-12 확인 당시 구성입니다. 2026-09-19 코드 반영에서 함수명을 바꾸지 않아
> 재설정할 항목은 없었고, 출석 웹앱만 버전 7로 새로 배포했습니다. 아래 결정으로 바뀌는
> 항목은 그 절에 따로 적습니다.

## 2026-09-19 결정 — 금요일 교육 트리거 제거

교육 출석 반영은 화요일 하루 한 번이면 충분하므로 **금요일 09:00~10:00 트리거를 없앱니다.**
삭제 함수 `removeFridayEducationTrigger`는 교육 프로젝트에 반영·확인 완료 상태입니다. 이 함수는
금요일 `main` 클록 트리거만 지우고 화요일 트리거는 유지하며, 결과 JSON에 지운 트리거와 남은
트리거를 함께 반환합니다. 함수명은 그대로 `main`을 유지하므로 나머지 트리거를 다시 만들 필요가
없습니다.

> **남은 수동 1단계**: 이 계정의 Apps Script 프로젝트는 API 원격 실행(`scripts.run`)이 저장소
> 오류(NOT_FOUND)로 차단되어 있어 API로는 실행할 수 없습니다. 교육 프로젝트 편집기에서
> `removeFridayEducationTrigger`를 **한 번 실행**해 금요일 트리거를 실제로 지우면 됩니다.
> 편집기 실행이 어려우면 트리거 화면에서 금요일 09:00~10:00의 `main` 클록 트리거 하나를 직접
> 삭제해도 같은 결과입니다. 실행 뒤에는 이 표의 금요일 `main` 행을 지우고 이 절의
> "수동 1단계" 안내를 완료로 표시해 주세요.

## 수동 함수

등록 프로젝트는 본인 전용 REST 실행 API와 편집기에서 미리보기를 실행한다. `npm run preview -- registration maintenance` 또는 `reporting`을 사용한다. 교육·집중교육 신청은 편집기의 아래 함수를 사용한다. 미리보기와 상태 조회는 명단 없이 집계만 출력한다.

- `previewRegistrationMaintenance`: 등록 보정·군 현황·방문 예정 집계, 데이터·메일 변경 없음
- `previewRegistrationReporting`: 수료 반영 예정·현재 보고 집계, 데이터·메일 변경 없음
- `applyRegistrationCorrectionsNow`: 승인 후 등록 보정만 실행, 메일 없음
- `syncNewFamilyData`: 승인 후 수료현황만 갱신, 메일 없음

- `previewEducationOperationalHealth`: 교육 반영 예정·대기 보고·미해결 검토 집계, 데이터·메일 변경 없음
- `previewEducationReviewReprocessing`: 검토 대상 재반영 예정 집계, 변경 없음
- `reprocessEducationReviews`: 검토 대상만 실제 반영, 커서·현재 군·팀 보존, 메일 없음
- `getIntensiveApplicationStatus`: 신청 완료·처리 대기 집계, 변경 없음
- `retryPendingIntensiveApplications`: 중단된 신청 단계부터 실제 재처리, 메일 없음
- `previewEducationDetailedReport`: 교육 상세 메일 본문을 시트·메일 변경 없이 확인
- `sortAttendanceSourceNewestFirst`: 출석 응답 시트를 타임스탬프 최신순으로 1회 정렬
- `sortEducationManagementNewestFirst`: 교육 출석 현황과 로그를 최신순으로 1회 정렬
- `migrateEducationCursorAndProcessPending`: 행 번호 커서를 시각 커서로 이전하며 미처리분 반영
- `removeFridayEducationTrigger`: 금요일 `main` 클록 트리거만 삭제(화요일 등 나머지는 유지, 여러 번 실행해도 안전)
- 시트 상단 `집중교육 → 참석 명단 반영`: `0`·`o`·`O`로 표시한 집중교육 참석자를 실제 반영하고 결과 건수를 알림으로 표시
- `syncIntensiveTraining`: 집중교육 출석 반영
- `applyIntensiveTrainingNow`: Apps Script 편집기에서 승인 후 집중교육 출석을 실제 반영(메일 없음, 시트 변경)
- `generateSettlementReport`: 결산 시트 생성 시도
- `setupSystem`: 집중교육 Form·관리자/공개 Spreadsheet·제출 트리거 최초 설치
- `verifySystem`: 집중교육 파일 수·공유 권한·시트·군→팀→참석자 분기·트리거 재검증
- `resetSystemProperties`: 집중교육 설치 속성과 제출 트리거 초기화(Drive 파일은 유지)
- 시트 상단 `⛪ 새가족 자동화 시스템`(REQ-MENU-001): `지금 반영하기`(군 현황판·방문 명단 반영, 메일 없음), `미리보기·검토 목록`(`검토 필요` 시트만 갱신), `방문 관리 기간 설정`. 예전 메뉴 함수(`updateNewFamilyStatusMenu` 등)는 편집기용으로 남아 있다. 이전 메뉴 구성: 군 현황판 갱신, 방문자 명단 동기화, 하반기 행사 집계 갱신, 방문 관리 현황·마감 확인, 마감일 지정·해제
- `rebuildUsageGuideSheet`: `사용법` 시트만 코드의 안내 목록으로 다시 만든다(REQ-MENU-003)
- `previewVisitorManagement`: 방문 반영 예정·행사 집계·마감일 확인(시트·속성·메일 변경 없음)

## 하반기 방문 관리 변경

2026-10-04 운영 화면에서 월요일 실행 함수가 `runRegistrationMaintenanceTrigger`, Head, 매주 월요일 08:00~09:00(GMT+09:00), 실패 즉시 알림인 것을 확인했습니다. 이 기존 실행에 방문 반영과 행사 집계를 적용했습니다. `runAllAutomationTrigger`는 같은 함수로 연결되는 호환 이름입니다. 새 실행 시점은 설치하지 않습니다. 자동 반영은 등록일 기준 2026-10-04부터, 행사는 2026-10-31·2026-11-01입니다. 운영 반영 상태는 [progress.md](../progress.md)에 기록합니다.

## 확인 당시 최근 실행

- `runAllAutomationTrigger`: 5.74초, 완료
- `runSystem`: 117.442초, 완료
- 화요일 `main`: 287.786초, 완료
- 금요일 `main`: 6.653초, 완료
- `sendNewcomerNotifications`: 14.49초, 완료

## 2026-12-05 등록 프로젝트 이전

2027 등록 스프레드시트에 묶인 새 프로젝트에서 `installRegistrationTriggers`로 월요일 08:00~09:00 `runRegistrationMaintenanceTrigger`와 금요일 11:00~12:00 `runRegistrationReportingTrigger`를 만든다(REQ-REG-005). 옛 등록 프로젝트(2026 파일에 묶인 것)의 같은 두 트리거는 삭제한다. 실패 알림 설정은 Apps Script 화면에서 새 트리거마다 직접 확인한다.

