// Keep this file identical in the education, registration and online-registration projects.
// 예약 실행 멈춤 알림(REQ-WATCH-001): 프로젝트끼리 상대의 마지막 성공 시각을 확인한다.
// 세 프로젝트가 이미 쓰는 서비스만 사용한다. 새 서비스를 더하면 권한 승인 전까지 예약 실행이 모두 멈춘다.
const RUN_WATCH_BOOK = '1zkMyEINpIZdJ4XJq_iYJKoQJ8RlPWIMz9_-cDYb5Wwc';
const RUN_WATCH_TAB = '_예약_실행_기록';
const RUN_WATCH_HEADER = ['작업', '마지막 성공', '지연을 알린 시각'];
const RUN_WATCH_HOUR_MS = 60 * 60 * 1000;
const RUN_WATCH_DAY_MS = 24 * RUN_WATCH_HOUR_MS;
// 감시를 시작한 날. 이보다 먼저 예정된 실행은 기록이 없어도 늦은 것으로 보지 않는다.
const RUN_WATCH_SINCE = Date.parse('2026-12-19T00:00:00+09:00');
// 예약 시간대 1시간에 실행 시간 여유 1시간을 더한다.
const RUN_WATCH_GRACE_MS = 2 * RUN_WATCH_HOUR_MS;
const RUN_WATCH_REPEAT_DAYS = 7;
// 순서가 기록 탭의 줄 순서다. 새 작업은 맨 뒤에 더한다. day는 0(일)~6(토)이고, 없으면 매일이다.
const RUN_WATCH_JOBS = [
  { key: 'REG_MAINTENANCE', project: '등록·보고', label: '등록 유지관리', when: '매주 월요일 08~09시', day: 1, hour: 8 },
  { key: 'EDUCATION_UPDATE', project: '교육 관리', label: '교육 출석 반영', when: '매주 화요일 17~18시', day: 2, hour: 17 },
  { key: 'COMPLETION_REPORT', project: '등록·보고', label: '수료·주간 통계', when: '매주 금요일 11~12시', day: 5, hour: 11 },
  { key: 'SMS_LIST', project: '교육 관리', label: '문자공지 명단', when: '매주 토요일 08~09시', day: 6, hour: 8 },
  { key: 'ONLINE_REGISTRATION', project: '온라인 등록', label: '온라인 등록 명단', when: '매일' }
];

/**
 * 예약 진입 함수를 감싼다. 원래 작업의 결과와 오류는 그대로 돌려준다.
 * send(message, settings)는 프로젝트의 공용 발송 관문이다.
 */
function withRunWatch_(jobKey, run, send) {
  let succeeded = false;
  try {
    const result = run();
    // 밀린 시트 쓰기를 여기서 끝낸다. 원래 작업의 쓰기 오류가 아래 감시 쪽에서 묻히지 않게 한다.
    SpreadsheetApp.flush();
    succeeded = true;
    return result;
  } finally {
    runWatchStep_('성공 기록', function () { if (succeeded) recordRunSuccess_(jobKey, Date.now()); });
    runWatchStep_('지연 확인', function () { alertLateRuns_(jobKey, Date.now(), send); });
  }
}

/** 감시 쪽 오류는 실행 로그에만 남긴다. 기록이 빠지면 다른 프로젝트가 늦은 것으로 알린다. */
function runWatchStep_(label, step) {
  try { step(); }
  catch (error) { console.log('예약 실행 감시 ' + label + ' 실패: ' + (error && error.message || error)); }
}

function runWatchSheet_(book, create) {
  let sheet = book.getSheetByName(RUN_WATCH_TAB);
  if (!sheet && create) {
    sheet = book.insertSheet(RUN_WATCH_TAB);
    sheet.getRange(1, 1, 1, RUN_WATCH_HEADER.length).setValues([RUN_WATCH_HEADER]);
    sheet.hideSheet();
  }
  return sheet;
}

/** 자기 줄의 한 칸만 고친다. 다른 프로젝트가 같은 때에 쓴 줄을 덮지 않는다. */
function writeRunWatchTime_(sheet, index, column, time) {
  sheet.getRange(index + 2, 1).setValue(RUN_WATCH_JOBS[index].label);
  sheet.getRange(index + 2, column).setValue(new Date(time)).setNumberFormat('yyyy-mm-dd hh:mm');
}

function recordRunSuccess_(jobKey, now) {
  const index = RUN_WATCH_JOBS.findIndex(function (job) { return job.key === jobKey; });
  if (index < 0) throw new Error('등록되지 않은 작업: ' + jobKey);
  writeRunWatchTime_(runWatchSheet_(SpreadsheetApp.openById(RUN_WATCH_BOOK), true), index, 2, now);
  SpreadsheetApp.flush();
}

/** 지금까지 끝났어야 하는 가장 최근 예정 시각(한국 시간 기준). */
function latestRunDue_(job, now) {
  const offset = 9 * RUN_WATCH_HOUR_MS;
  const local = now + offset;
  const today = Math.floor(local / RUN_WATCH_DAY_MS);
  // 매일 작업은 실행 시각이 바뀌어도 되게 어제 0시부터 본다.
  if (job.day === undefined) return (today - 1) * RUN_WATCH_DAY_MS - offset;
  // 1970-01-01은 목요일(4)이다.
  const daysAgo = ((today + 4) % 7 - job.day + 7) % 7;
  const start = (today - daysAgo) * RUN_WATCH_DAY_MS + job.hour * RUN_WATCH_HOUR_MS;
  return (start + RUN_WATCH_GRACE_MS <= local ? start : start - 7 * RUN_WATCH_DAY_MS) - offset;
}

function readRunWatch_(book, now) {
  const sheet = runWatchSheet_(book, false);
  const rows = sheet ? sheet.getRange(2, 1, RUN_WATCH_JOBS.length, 3).getValues() : [];
  const time = function (value) {
    const parsed = value ? new Date(value).getTime() : NaN;
    return Number.isFinite(parsed) ? parsed : null;
  };
  return RUN_WATCH_JOBS.map(function (job, index) {
    const row = rows[index] || [];
    const last = time(row[1]);
    const due = latestRunDue_(job, now);
    return { job: job, index: index, last: last, alerted: time(row[2]),
      late: due >= RUN_WATCH_SINCE && (last === null || last < due) };
  });
}

/** 마지막 성공 뒤에 이미 알린 지연은 7일마다 한 번만 알린다. 실행 시각이 조금씩 달라 날짜로 센다. */
function shouldAlertRun_(state, now) {
  if (!state.late) return false;
  if (state.alerted === null || (state.last !== null && state.alerted <= state.last)) return true;
  const day = function (time) { return Math.floor((time + 9 * RUN_WATCH_HOUR_MS) / RUN_WATCH_DAY_MS); };
  return day(now) - day(state.alerted) >= RUN_WATCH_REPEAT_DAYS;
}

function alertLateRuns_(jobKey, now, send) {
  const own = RUN_WATCH_JOBS.find(function (job) { return job.key === jobKey; });
  const book = SpreadsheetApp.openById(RUN_WATCH_BOOK);
  const states = readRunWatch_(book, now).filter(function (state) {
    return state.job.project !== own.project && shouldAlertRun_(state, now);
  });
  if (!states.length) return;
  const settings = readMailRouteBook_(book, true);
  const message = createRunWatchMessage_(states);
  message.recipients = runWatchRecipients_(settings);
  send(message, settings);
  const sheet = runWatchSheet_(book, true);
  states.forEach(function (state) { writeRunWatchTime_(sheet, state.index, 3, now); });
  SpreadsheetApp.flush();
}

/** 등록 유지관리 결과를 받는 한 명. 그 설정이 없으면 적용본의 테스트 수신자다. */
function runWatchRecipients_(settings) {
  const target = settings.routes.REG_MAINTENANCE && settings.routes.REG_MAINTENANCE[''];
  const to = target && target.state === '적용' && target.to.length
    ? target.to : settings.contacts && settings.contacts.testRecipient;
  if (!to || to.length !== 1) throw new Error('멈춤 알림을 받을 사람을 확인해 주세요.');
  return to.slice();
}

function formatRunWatchTime_(time) {
  return time === null ? '기록 없음' : Utilities.formatDate(new Date(time), 'Asia/Seoul', 'yyyy-MM-dd HH:mm');
}

function createRunWatchMessage_(states) {
  const lines = states.map(function (state) {
    return '- ' + state.job.label + ' (' + state.job.project + ' 프로젝트)\n' +
      '  예정: ' + state.job.when + '\n  마지막 성공: ' + formatRunWatchTime_(state.last);
  });
  return {
    // 같은 날 다른 작업이 새로 늦어도 발송 번호가 겹치지 않게 한다.
    key: states.map(function (state) { return state.job.key; }).join(' '),
    subject: '[새가족 자동화] ⚠ 예약 실행 확인 필요 | ' +
      states.map(function (state) { return state.job.label; }).join(', '),
    body: '아래 예약 실행이 예정된 시각에 정상으로 끝난 기록이 없습니다.\n\n' + lines.join('\n') +
      '\n\n확인 방법\n' +
      '1. 해당 파일에서 확장 프로그램 → Apps Script를 엽니다.\n' +
      '2. 왼쪽 실행 메뉴에서 실패한 실행과 오류 문구를 봅니다.\n' +
      '3. 실행 기록이 없으면 왼쪽 트리거 메뉴에 예약이 남아 있는지, 권한 승인이 필요한지 봅니다.\n\n' +
      '계속 멈춰 있으면 7일마다 한 번 알립니다. 다시 정상으로 끝나면 알림도 멈춥니다.'
  };
}

/** 편집기에서 실행한다. 시트와 메일을 바꾸지 않고 작업별 기록만 실행 로그에 보여 준다. */
function showRunWatchStatus() {
  const text = readRunWatch_(SpreadsheetApp.openById(RUN_WATCH_BOOK), Date.now()).map(function (state) {
    return state.job.label + ': 마지막 성공 ' + formatRunWatchTime_(state.last) + (state.late ? ' · 늦음' : '');
  }).join('\n');
  console.log('예약 실행 기록\n' + text);
  return text;
}
