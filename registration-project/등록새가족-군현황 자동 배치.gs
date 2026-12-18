/**
 * 등록/군 현황/방문자 자동화 - 안전한 배치 처리 버전
 */
const REGISTRATION_AUTOMATION = Object.freeze({
  active: true,
  mode: 'PRODUCTION',
  testRecipient: 'ksj747172@gmail.com',
  productionAdminRecipients: [
    'ksj747172@gmail.com',
    'kimth6805@gmail.com',
    'rayo072@naver.com'
  ],
  // 첫 군·팀 설정이 적용되기 전까지 사용할 운영 배치와 보고 대상입니다.
  groups: ['신', '조', '명', '총', '영', '석', '전', '슬', '임'],
  // 2026과 2027에 모두 있는 군(신·임·전·슬)만 기존 담당자 메일을 유지한다(2026-12-05 결정).
  // 2027에 없는 군(조·명·총·석·영)은 비워 둔다. 군·팀 설정에서 메일을 비운 군은 이 표의
  // 같은 군 주소를 이어받는다. 이 표의 키는 위 groups와 같게 유지한다.
  groupRecipients: {
    '신': 'smk941129@gmail.com',
    '조': '',
    '총': '',
    '석': '',
    '전': 'jbr0196@naver.com',
    '명': '',
    '임': 'dkssud2521@naver.com',
    '슬': 'l__seul@naver.com',
    '영': ''
  },
  registrationSpreadsheetId: '1jm0e72ydcHKK0vmDJcwu40ImX5DW5fQ634mCz508ZP8',
  educationSpreadsheetId: '1EEIAL39SgRtO1JTe8zpZ4qDMCf_qF-bfrtxn6jfpLgg',
  attendanceSpreadsheetId: '1PKQY3wVgSpk6SqJa9dCyCAV54CIzZF03d-ePReFGwxs',
  attendanceSheetName: '설문지 응답 시트1',
  autoCorrectionEnabled: true,
  correctionStatePrefix: 'REGISTRATION_EDUCATION_CORRECTION_',
  registrationSheetName: '등록 새가족',
  dashboardSheetName: '등록 새가족 군 현황',
  visitedSheetName: '하반기 방문 새가족',
  completionSheetName: '새가족교육 수료현황',
  educationSheetName: '교육 출석 현황',
  logSheetName: '자동화 로그',
  visitorStartDate: '2027-01-01'
});

/**
 * 군 현황판 열 배치. 예배 구분(4부/5부)은 군을 나누지 않고,
 * "스스로"만 4부·5부 열로 나눠 한눈에 구분되게 합니다.
 * 열 번호는 0부터 세며 시트 열 번호는 +1 입니다.
 */
function readRegistrationOrg_() {
  return typeof readOrgConfiguration_ === 'function' ? readOrgConfiguration_() : null;
}

function registrationGroups_(configuration) {
  if (configuration) {
    // 설정에서 메일을 비운 군은 2026에도 있던 군이면 기존 담당자 메일을 이어받는다.
    return configuration.groups.map(function (group) {
      const recipient = String(group.recipient || '').trim() ||
        String(REGISTRATION_AUTOMATION.groupRecipients[group.key] || '').trim();
      return Object.assign({}, group, { recipient: recipient });
    });
  }
  return REGISTRATION_AUTOMATION.groups.map(function (key) {
    return { key: key, label: key, recipient: REGISTRATION_AUTOMATION.groupRecipients[key] };
  });
}

function registrationGroupKey_(value, configuration) {
  if (!configuration) return normalizeAttendanceGroupForRegistration_(value);
  const group = findOrgGroup_(configuration, value);
  return group ? group.key : '';
}

/**
 * 등록 행의 군을 현재 편성에서 찾는다.
 * 2026에 등록한 사람의 군 글자는 시트에 옛 편성 그대로 남아 있고, 신·임·전·슬처럼 글자가 같아도
 * 다른 군을 뜻할 수 있다. 팀 이름은 편성 안에서 하나뿐이므로 팀을 먼저 보고, 팀을 찾지 못할 때만
 * (없어진 팀, 팀 칸이 빈 경우) 군 글자를 쓴다. 편성이 적용되지 않았으면 기존 방식 그대로다.
 */
function registrationGroupKeyForRow_(rawGroup, rawTeam, configuration) {
  if (!configuration) return registrationGroupKey_(rawGroup, configuration);
  const team = String(rawTeam || '').trim().normalize('NFC').replace(/\([^)]*\)$/, '').trim();
  if (team) {
    const owners = configuration.groups.filter(function (group) {
      return (group.teams || []).some(function (name) { return String(name).normalize('NFC') === team; });
    });
    if (owners.length === 1) return owners[0].key;
    if (owners.length > 1) {
      const byLetter = registrationGroupKey_(rawGroup, configuration);
      return owners.some(function (group) { return group.key === byLetter; }) ? byLetter : '';
    }
  }
  return registrationGroupKey_(rawGroup, configuration);
}

function createDashboardLayout_(configuration) {
  const groups = registrationGroups_(configuration);
  const groupStartColumn = 1;
  const self4 = groupStartColumn + groups.length;
  return Object.freeze({
    configuration: configuration,
    headerRows: 2,
    totalsRow: 3,
    startRow: 4,
    columns: groups.length + 5,
    legacyColumns: 20,
    dateColumn: 0,
    groupStartColumn: groupStartColumn,
    groupOrder: Object.freeze(groups.map(function (group) { return group.key; })),
    groupLabels: Object.freeze(groups.map(function (group) { return group.label; })),
    selfColumns: Object.freeze({ '4': self4, '5': self4 + 1 }),
    unassignedColumn: self4 + 2,
    totalColumn: self4 + 3
  });
}

const DASHBOARD_LAYOUT = createDashboardLayout_(null);

function registrationDashboardLayout_() {
  const configuration = readRegistrationOrg_();
  return configuration ? createDashboardLayout_(configuration) : DASHBOARD_LAYOUT;
}

// 시트 메뉴(onOpen)는 `메뉴·검토·사용법.gs`에 있습니다(REQ-MENU-001).
function runRegistrationMaintenanceTrigger() {
  if (!REGISTRATION_AUTOMATION.active) {
    console.log('등록 자동화가 비활성 상태라 실행하지 않았습니다.');
    return;
  }
  return watchRegistrationRun_('REG_MAINTENANCE', function () {
    return withRegistrationLock_(function () {
      return runRegistrationMaintenance_({
        dryRun: false,
        sendEmail: true,
        label: '정기 실행'
      });
    });
  });
}

/** 운영 예약 실행만 성공 기록과 멈춤 확인을 한다(REQ-WATCH-001). */
function watchRegistrationRun_(jobKey, run) {
  return REGISTRATION_AUTOMATION.mode === 'PRODUCTION'
    ? withRunWatch_(jobKey, run, sendRegistrationEmail_) : run();
}

/**
 * 기존 설치형 트리거 함수명 호환용.
 */
function runAllAutomationTrigger() {
  return runRegistrationMaintenanceTrigger();
}

/**
 * 이 프로젝트의 예약 실행 두 개를 한 번에 만든다(REQ-REG-005).
 * - 매주 월요일 08:00~09:00 runRegistrationMaintenanceTrigger
 * - 매주 금요일 11:00~12:00 runRegistrationReportingTrigger
 * 같은 함수의 기존 시계 트리거는 먼저 지우고 다시 만들어, 여러 번 실행해도 두 개만 남는다.
 * 다른 함수의 트리거는 건드리지 않는다. 시트·메일·속성은 바꾸지 않는다.
 */
function installRegistrationTriggers() {
  const wanted = [
    { handler: 'runRegistrationMaintenanceTrigger', day: ScriptApp.WeekDay.MONDAY, hour: 8 },
    { handler: 'runRegistrationReportingTrigger', day: ScriptApp.WeekDay.FRIDAY, hour: 11 }
  ];
  // 같은 작업을 실행하는 옛 별칭(runAllAutomationTrigger·runSystem)의 시계 트리거도 함께 지워 이중 실행을 막는다.
  const handlers = wanted.map(function (item) { return item.handler; })
    .concat(['runAllAutomationTrigger', 'runSystem']);
  const removed = [];
  ScriptApp.getProjectTriggers().forEach(function (trigger) {
    if (handlers.indexOf(trigger.getHandlerFunction()) < 0) return;
    if (trigger.getTriggerSource() !== ScriptApp.TriggerSource.CLOCK) return;
    removed.push(trigger.getHandlerFunction());
    ScriptApp.deleteTrigger(trigger);
  });
  const created = wanted.map(function (item) {
    ScriptApp.newTrigger(item.handler)
      .timeBased()
      .onWeekDay(item.day)
      .atHour(item.hour)
      .inTimezone('Asia/Seoul')
      .create();
    return item.handler;
  });
  const result = { removed: removed, created: created };
  console.log(JSON.stringify(result));
  return result;
}

function previewRegistrationMaintenance() {
  return withRegistrationLock_(function () {
    const result = runRegistrationMaintenance_({
      dryRun: true,
      sendEmail: false,
      label: '미리보기'
    });
    console.log(JSON.stringify(summarizeRegistrationExecution_(result)));
    return result;
  });
}

/** 담당자 승인 후 등록 보정만 실행한다. 현황판·방문 명단·메일은 처리하지 않는다. */
function applyRegistrationCorrectionsNow() {
  if (!REGISTRATION_AUTOMATION.active || !REGISTRATION_AUTOMATION.autoCorrectionEnabled) {
    throw new Error('등록 자동 보정이 비활성 상태입니다.');
  }
  return withRegistrationLock_(function () {
    const result = reconcileRegistrationWithLatestAttendance_({ dryRun: false });
    console.log(JSON.stringify(summarizeRegistrationExecution_(result)));
    return result;
  });
}

// 실행 로그에 개인정보 상세 대신 숫자·상태와 목록 건수만 남긴다.
function summarizeRegistrationExecution_(value) {
  if (Array.isArray(value)) return value.length;
  if (value && typeof value === 'object') {
    const summary = {};
    Object.keys(value).forEach(function (key) {
      if (typeof value[key] !== 'string') summary[key] = summarizeRegistrationExecution_(value[key]);
    });
    return summary;
  }
  return typeof value === 'number' || typeof value === 'boolean' ? value : null;
}

/**
 * 사용자 승인 후에만 실행합니다. 메일은 테스트 수신자 한 명에게만 갑니다.
 */
function runRegistrationMaintenanceTest() {
  return withRegistrationLock_(function () {
    return runRegistrationMaintenance_({
      dryRun: true,
      sendEmail: true,
      forceTestRecipient: true,
      label: '상세 테스트(미리보기)'
    });
  });
}

function runRegistrationMaintenance_(options) {
  const settings = options.sendEmail ? registrationMailSnapshot_(options.forceTestRecipient) : null;
  const recipients = options.sendEmail
    ? registrationMailRecipients_('REG_MAINTENANCE', options.forceTestRecipient, settings) : [];
  const reconciliation = reconcileRegistrationWithLatestAttendance_({
    dryRun: options.dryRun ||
      !REGISTRATION_AUTOMATION.autoCorrectionEnabled
  });
  const dashboard = updateNewFamilyStatus_({ dryRun: options.dryRun });
  let visitors;
  try {
    visitors = syncRegisteredToVisited_({ dryRun: options.dryRun });
  } catch (error) {
    visitors = error.visitorResult || { added: 0, updated: 0,
      addedDetails: [], updatedDetails: [], review: [] };
    visitors.error = String(error.message || error);
    visitors.review.push({ reason: '방문 동기화 실패: ' + visitors.error });
  }
  const result = {
    dryRun: Boolean(options.dryRun),
    autoCorrectionEnabled:
      Boolean(REGISTRATION_AUTOMATION.autoCorrectionEnabled),
    reconciliation: reconciliation,
    dashboard: dashboard,
    visitors: visitors
  };

  if (!options.dryRun) {
    writeRegistrationLog_('runRegistrationMaintenance', result);
  }

  const reviewCount =
    reconciliation.review.length +
    dashboard.review.length + visitors.review.length;
  // 결과 메일은 담당자가 할 일(검토 필요, 군을 정해 줄 스스로 등록자, 방문 동기화 실패, 인원 불일치)이
  // 있을 때만 보낸다(REQ-MAIL-002). 미배정 등록자는 검토에 이미 들어 있다.
  // 테스트 실행은 메일 확인이 목적이므로 항상 보낸다.
  const needsGroup = (dashboard.attention || []).some(function (item) { return item.kind === '스스로'; });
  result.hasProblem = reviewCount > 0 || needsGroup || Boolean(visitors.error) ||
    !(dashboard.verification && dashboard.verification.matched);
  if (options.sendEmail && (result.hasProblem || options.forceTestRecipient)) {
    const changeLabel = result.dryRun ||
      !result.autoCorrectionEnabled ? '변경 예정' : '자동 수정';

    sendRegistrationEmail_({
      recipients: recipients,
      delivery: settings && mailRoutingDelivery_(settings, 'REG_MAINTENANCE', '', registrationMailDate_()),
      subject: '[새가족 자동화] ' + options.label + ' | ' +
        changeLabel + ' ' + reconciliation.changes.length +
        '건 · 스스로/미배정 ' +
        (dashboard.attention || []).length + '명 · 검토 ' +
        reviewCount + '건 · 방문 추가 ' + visitors.added +
        '건 · 등록 표시 ' + visitors.updated + '건' +
        (visitors.error ? ' · ⚠ 방문 동기화 실패' : '') +
        (dashboard.verification.matched ? '' : ' · ⚠ 인원 불일치'),
      body: createDetailedRegistrationMaintenanceText_(result, options.label),
      htmlBody: createDetailedRegistrationMaintenanceHtml_(result, options.label),
      forceTestRecipient: Boolean(options.forceTestRecipient)
    });
  }
  if (visitors.error && !options.dryRun) {
    throw new Error('방문 동기화 실패. 완료한 작업과 검토 내역은 결과 메일에 표시했습니다: ' + visitors.error);
  }
  return result;
}

function updateNewFamilyStatusMenu() {
  if (!REGISTRATION_AUTOMATION.active &&
      REGISTRATION_AUTOMATION.mode === 'PRODUCTION') {
    throw new Error('등록 자동화가 비활성 상태입니다.');
  }
  const result = withRegistrationLock_(function () {
    return updateNewFamilyStatus_({ dryRun: false });
  });
  SpreadsheetApp.getUi().alert(
    '군 현황판 업데이트 완료\n배치: ' + result.processed +
    '명 (미배정 열: ' + result.unassigned + '명)\n' +
    result.verification.message + '\n검토 필요: ' +
    result.review.length + '건'
  );
  return result;
}

function syncRegisteredToVisitedMenu() {
  if (!REGISTRATION_AUTOMATION.active && REGISTRATION_AUTOMATION.mode === 'PRODUCTION') {
    throw new Error('등록 자동화가 비활성 상태입니다.');
  }
  const result = withRegistrationLock_(function () {
    return syncRegisteredToVisited_({dryRun: false});
  });
  SpreadsheetApp.getUi().alert(visitorSummaryText_(result));
  return result;
}

/**
 * 등록 행 하나가 현황판의 어느 열로 가는지 결정합니다.
 * 어떤 입력에서도 열 번호 없는 결과를 돌려주지 않습니다 - 확정하지 못하면
 * '미배정' 열로 보내고 assigned:false 로 검토 대상임을 알립니다.
 */
function resolveDashboardGroupColumn_(group, introducer, service, layout = registrationDashboardLayout_(), team = '') {
  const raw = String(group || '').trim();
  const intro = String(introducer || '').trim();
  const isSelf = raw === '스스로' || raw === '군배정필요' ||
    (!raw && intro === '스스로');

  if (isSelf) {
    const selfColumn = layout.selfColumns[String(service)];
    if (selfColumn === undefined) {
      return {
        column: layout.unassignedColumn,
        assigned: false,
        reason: '스스로 등록인데 예배 구분(4/5)이 없어 미배정 열로 배치: ' +
          (String(service || '').trim() || '빈값')
      };
    }
    return { column: selfColumn, assigned: true, reason: '' };
  }

  const index = layout.groupOrder.indexOf(
    registrationGroupKeyForRow_(raw, team, layout.configuration)
  );
  if (index === -1) {
    return {
      column: layout.unassignedColumn,
      assigned: false,
      reason: '군을 확인할 수 없어 미배정 열로 배치: ' + (raw || '빈값')
    };
  }
  return {
    column: layout.groupStartColumn + index,
    assigned: true,
    reason: ''
  };
}

/**
 * 1~2행 머리글 값을 만듭니다. 시트를 건드리지 않는 순수 함수라 테스트가 쉽습니다.
 */
function buildNewFamilyStatusHeader_(layout = registrationDashboardLayout_()) {
  const width = layout.columns;
  const top = new Array(width).fill('');
  const bottom = new Array(width).fill('');

  // 1행은 여러 열을 묶는 이름만 담습니다. 필터가 걸린 시트에서는 1행이 필터
  // 머리글이라 세로 병합이 거부되므로, 한 열짜리 제목을 1행에도 적으면 2행과
  // 같은 글자가 두 번 나와 겹쳐 보입니다. 그래서 1행은 묶음 전용으로 둡니다.
  top[layout.groupStartColumn] = '군 배정 (4·5부 통합)';
  top[layout.selfColumns['4']] = '스스로';

  // 2행이 열 이름 행입니다. 모든 열의 이름이 여기 한 줄에 모입니다.
  bottom[layout.dateColumn] = '날짜';
  layout.groupLabels.forEach(function (group, index) {
    bottom[layout.groupStartColumn + index] = group;
  });
  bottom[layout.selfColumns['4']] = '4부';
  bottom[layout.selfColumns['5']] = '5부';
  bottom[layout.unassignedColumn] = '미배정';
  bottom[layout.totalColumn] = '합계';

  return [top, bottom];
}

/**
 * 머리글의 병합은 보기 좋으라고 하는 것뿐입니다. 시트에 필터가 걸려 있으면
 * Google Sheets가 "필터 헤더 위에는 수직 병합을 만들 수 없습니다"로 거부하므로,
 * 실패해도 이름 배치는 그대로 두고 넘어갑니다. 꾸미기가 데이터 기록을 막으면 안 됩니다.
 */
function tryMergeHeaderRange_(sheet, row, column, numRows, numColumns) {
  try {
    sheet.getRange(row, column, numRows, numColumns).merge();
    return true;
  } catch (error) {
    console.log('머리글 병합 생략: ' + error.message);
    return false;
  }
}

function writeNewFamilyStatusHeader_(sheet, layout = registrationDashboardLayout_(), clearWidth = dashboardClearWidth_(sheet, layout)) {
  const width = layout.columns;

  // 이전 배치(20열)의 머리글이 오른쪽에 남지 않도록 먼저 넓게 지웁니다.
  const stale = sheet.getRange(1, 1, layout.headerRows, clearWidth);
  try {
    stale.breakApart();
  } catch (error) {
    console.log('머리글 병합 해제 생략: ' + error.message);
  }
  stale.clearContent();
  stale.setBackground(null);

  const header = sheet.getRange(1, 1, layout.headerRows, width);
  header.setValues(buildNewFamilyStatusHeader_(layout))
    .setHorizontalAlignment('center')
    .setVerticalAlignment('middle')
    .setFontWeight('bold')
    .setBackground('#D9EAD3');

  // 가로 병합(1행짜리 여러 열)만 시도합니다. 세로 병합은 필터가 걸린 시트에서
  // 항상 거부되므로 아예 하지 않고, 대신 단일 열 제목을 두 행에 모두 씁니다.
  const groupMerged = layout.groupOrder.length <= 1 ||
    tryMergeHeaderRange_(sheet, 1, layout.groupStartColumn + 1,
      1, layout.groupOrder.length);
  const selfMerged = tryMergeHeaderRange_(sheet, 1, layout.selfColumns['4'] + 1, 1, 2);
  return groupMerged && selfMerged;
}

function dashboardClearWidth_(sheet, layout) {
  let managedWidth = layout.legacyColumns;
  if (layout.configuration && sheet.getLastColumn() > managedWidth) {
    const previousHeader = sheet.getRange(2, 1, 1, sheet.getLastColumn()).getValues()[0];
    const previousTotal = previousHeader.indexOf('합계');
    if (previousTotal >= 0 && previousHeader[previousTotal - 1] === '미배정') {
      managedWidth = Math.max(managedWidth, previousTotal + 1);
    }
  }
  return Math.min(Math.max(managedWidth, layout.columns), sheet.getMaxColumns());
}

function ensureRegistrationColumns_(sheet, requiredColumns) {
  const missing = requiredColumns - sheet.getMaxColumns();
  if (missing > 0) sheet.insertColumnsAfter(sheet.getMaxColumns(), missing);
}

function updateNewFamilyStatus_(options) {
  const layout = registrationDashboardLayout_();
  const ss = getRegistrationSpreadsheet_();
  const sourceSheet = ss.getSheetByName(
    REGISTRATION_AUTOMATION.registrationSheetName
  );
  const targetSheet = ss.getSheetByName(
    REGISTRATION_AUTOMATION.dashboardSheetName
  );
  if (!sourceSheet || !targetSheet) {
    throw new Error('등록 새가족 또는 군 현황 시트를 찾을 수 없습니다.');
  }

  const data = sourceSheet.getDataRange().getValues().slice(1);
  const grouped = new Map();
  const review = [];
  // 담당자가 직접 군을 정해 줘야 하는 사람들 - 스스로 등록자와 미배정자.
  const attention = [];
  // 대조용: 등록 명단에서 이름이 있는 행 수. 현황판 집계와 독립적으로 셉니다.
  let registrationPeople = 0;
  const unplaced = [];
  let processed = 0;
  let unassigned = 0;

  data.forEach(function (row, index) {
    const name = String(row[5] || '').trim();
    if (!name) return;
    registrationPeople += 1;

    const serviceText = String(row[2] || '').trim() || '미상';
    const groupText = String(row[3] || '').trim() || '빈값';
    const introducerText = String(row[10] || '').trim();
    const date = parseRegistrationDate_(row[1]);

    if (!date) {
      // 배치할 날짜가 없으면 현황판에 쓸 자리가 없습니다. 검토로만 보고합니다.
      const dateReason = '등록일을 해석할 수 없어 현황판에 배치하지 못함: ' +
        (String(row[1] || '').trim() || '빈값');
      review.push({ row: index + 2, name: name, reason: dateReason });
      unplaced.push({ row: index + 2, name: name, reason: dateReason });
      attention.push({
        kind: '미배정',
        row: index + 2,
        name: name,
        date: '미상',
        service: serviceText,
        group: groupText,
        introducer: introducerText,
        note: dateReason
      });
      return;
    }

    const placement = resolveDashboardGroupColumn_(
      row[3], row[10], Number(row[2]), layout, row[4]
    );
    if (!placement.assigned) {
      unassigned += 1;
      review.push({ row: index + 2, name: name, reason: placement.reason });
    }

    const isSelfColumn =
      placement.column === layout.selfColumns['4'] ||
      placement.column === layout.selfColumns['5'];
    if (isSelfColumn || !placement.assigned) {
      attention.push({
        kind: placement.assigned ? '스스로' : '미배정',
        row: index + 2,
        name: name,
        date: Utilities.formatDate(date, 'Asia/Seoul', 'M/d'),
        service: serviceText,
        group: groupText,
        introducer: introducerText,
        note: placement.reason || '군 배정이 필요합니다'
      });
    }

    const key = Utilities.formatDate(date, 'Asia/Seoul', 'yyyy-MM-dd');
    if (!grouped.has(key)) {
      grouped.set(key, {
        date: date,
        display: Utilities.formatDate(date, 'Asia/Seoul', 'M/d'),
        columns: {}
      });
    }
    const columns = grouped.get(key).columns;
    if (!columns[placement.column]) columns[placement.column] = [];
    columns[placement.column].push(name);
    processed += 1;
  });

  const days = Array.from(grouped.values()).sort(function (a, b) {
    return a.date.getTime() - b.date.getTime();
  });
  const width = layout.columns;
  const output = [];
  const backgrounds = [];

  days.forEach(function (day, dayIndex) {
    const columnKeys = Object.keys(day.columns);
    let rowsForDay = 1;
    columnKeys.forEach(function (column) {
      rowsForDay = Math.max(rowsForDay, day.columns[column].length);
    });

    const color = dayIndex % 2 === 0 ? '#FFF2CC' : '#FFFFFF';
    const start = output.length;
    for (let offset = 0; offset < rowsForDay; offset++) {
      output.push(new Array(width).fill(''));
      backgrounds.push(new Array(width).fill(color));
    }

    output[start][layout.dateColumn] = day.display;
    let dayTotal = 0;

    columnKeys.forEach(function (column) {
      const names = day.columns[column].slice().sort();
      dayTotal += names.length;
      names.forEach(function (name, offset) {
        output[start + offset][Number(column)] = name;
      });
    });
    output[start][layout.totalColumn] = dayTotal;
  });

  // --- 합계 행 -------------------------------------------------------------
  // 명단이 다 그려진 뒤, 출력 배열에서 직접 세어 만듭니다. 집계 변수를 다시
  // 쓰지 않는 이유는 그러면 같은 수를 두 번 적는 것일 뿐 대조가 되지 않기
  // 때문입니다. 아래 검증이 이 둘을 실제로 맞춰 봅니다.
  const columnTotals = countDashboardColumns_(output, layout);
  const totalsRow = new Array(width).fill('');
  totalsRow[layout.dateColumn] = '합계';
  let renderedNames = 0;
  // 인원이 없는 군도 빈칸이 아니라 0으로 적습니다. 합계 행의 빈칸은
  // "없음"과 "세지 않음"을 구분하지 못합니다.
  for (let column = 0; column < width; column++) {
    if (column === layout.dateColumn) continue;
    if (column === layout.totalColumn) continue;
    const count = columnTotals[column] || 0;
    totalsRow[column] = count;
    renderedNames += count;
  }
  totalsRow[layout.totalColumn] = renderedNames;

  // 주별 합계 열을 따로 더해 본 값. 위와 다른 경로로 얻은 같은 수여야 합니다.
  const weeklyTotalSum = output.reduce(function (sum, row) {
    const value = Number(row[layout.totalColumn]);
    return sum + (isNaN(value) ? 0 : value);
  }, 0);

  // --- 인원 대조 -----------------------------------------------------------
  // 서로 다른 세 경로로 얻은 수가 모두 같아야 합니다.
  //   registrationPeople : 등록 명단에서 이름이 있는 행 수
  //   processed          : 배치 단계에서 센 수
  //   renderedNames      : 실제로 출력된 칸을 다시 세어 얻은 수
  const verification = {
    registrationPeople: registrationPeople,
    processed: processed,
    renderedNames: renderedNames,
    weeklyTotalSum: weeklyTotalSum,
    unplaced: unplaced,
    matched: registrationPeople === processed &&
      processed === renderedNames &&
      renderedNames === weeklyTotalSum,
    difference: registrationPeople - renderedNames,
    message: ''
  };
  verification.message = describeDashboardVerification_(verification);
  if (!verification.matched) {
    review.push({
      row: '-',
      name: '(인원 대조)',
      reason: verification.message
    });
  }

  if (!options.dryRun) {
    const totalsRowIndex = layout.totalsRow;
    const startRow = layout.startRow;
    ensureRegistrationColumns_(targetSheet, width);

    // 합계 행부터 아래로, 이전 배치가 남긴 내용과 배경색을 먼저 지웁니다.
    const clearWidth = dashboardClearWidth_(targetSheet, layout);
    const oldRows = Math.max(
      targetSheet.getLastRow() - totalsRowIndex + 1, 0
    );
    if (oldRows > 0) {
      const oldRange = targetSheet.getRange(
        totalsRowIndex, 1, oldRows, clearWidth
      );
      oldRange.clearContent();
      oldRange.setBackground(null);
    }

    ensureRegistrationRows_(targetSheet, startRow + output.length - 1);
    if (output.length > 0) {
      targetSheet.getRange(startRow, 1, output.length, width)
        .setValues(output)
        .setBackgrounds(backgrounds)
        .setHorizontalAlignment('center')
        .setVerticalAlignment('middle');
    }

    // 합계 행은 명단을 다 쓴 뒤에 씁니다.
    targetSheet.getRange(totalsRowIndex, 1, 1, width)
      .setValues([totalsRow])
      .setBackgrounds([new Array(width).fill('#FFF2CC')])
      .setHorizontalAlignment('center')
      .setVerticalAlignment('middle')
      .setFontWeight('bold');

    // 머리글은 마지막에 씁니다. 머리글 쪽 문제로 명단 기록이 막히면 안 됩니다
    // (필터가 걸린 시트에서 병합이 거부되던 실제 사고).
    writeNewFamilyStatusHeader_(targetSheet, layout, clearWidth);
  }

  return {
    processed: processed,
    unassigned: unassigned,
    outputRows: output.length,
    review: review,
    attention: attention,
    totals: columnTotals,
    verification: verification
  };
}

/**
 * 출력 배열에서 이름이 들어간 칸을 열별로 셉니다.
 * 날짜 열과 합계 열은 이름이 아니므로 세지 않습니다.
 */
function countDashboardColumns_(output, layout = registrationDashboardLayout_()) {
  const totals = {};
  output.forEach(function (row) {
    for (let column = 0; column < layout.columns; column++) {
      if (column === layout.dateColumn) continue;
      if (column === layout.totalColumn) continue;
      if (!String(row[column] || '').trim()) continue;
      totals[column] = (totals[column] || 0) + 1;
    }
  });
  return totals;
}

/**
 * 인원 대조 결과를 사람이 읽을 한 문장으로 만듭니다.
 * 맞으면 근거가 된 수를 함께 적습니다 - "이상 없음"만으로는
 * 검사가 실제로 무엇을 봤는지 알 수 없기 때문입니다.
 */
function describeDashboardVerification_(verification) {
  if (verification.matched) {
    return '인원 일치: 등록 명단 ' + verification.registrationPeople +
      '명 = 현황판 기록 ' + verification.renderedNames +
      '명 = 주별 합계 총합 ' + verification.weeklyTotalSum + '명';
  }
  let text = '인원 불일치 - 등록 명단 ' + verification.registrationPeople +
    '명 / 배치 집계 ' + verification.processed +
    '명 / 현황판 기록 ' + verification.renderedNames +
    '명 / 주별 합계 총합 ' + verification.weeklyTotalSum + '명';
  if (verification.unplaced.length) {
    text += ' · 현황판에 배치하지 못한 사람 ' +
      verification.unplaced.length + '명: ' +
      verification.unplaced.map(function (item) {
        return item.name + '(등록 ' + item.row + '행)';
      }).join(', ');
  }
  return text;
}

function syncRegisteredToVisited_(options) {
  return readAndSyncVisitors_(options);
}

function createRegistrationMaintenanceText_(result) {
  let text = '';
  text += '군 현황 배치: ' + result.dashboard.processed + '명\n';
  text += '미배정 열: ' + (result.dashboard.unassigned || 0) + '명\n';
  text += result.dashboard.verification.message + '\n';
  text += '군 현황 출력: ' + result.dashboard.outputRows + '행\n';
  text += '검토 필요: ' + result.dashboard.review.length + '건\n';
  return text;
}

function reconcileRegistrationWithLatestAttendance_(options) {
  const configuration = readRegistrationOrg_();
  const registrationSS = getRegistrationSpreadsheet_();
  const attendanceSS = SpreadsheetApp.openById(
    REGISTRATION_AUTOMATION.attendanceSpreadsheetId
  );
  const registrationSheet = registrationSS.getSheetByName(
    REGISTRATION_AUTOMATION.registrationSheetName
  );
  const attendanceSheet = attendanceSS.getSheetByName(
    REGISTRATION_AUTOMATION.attendanceSheetName
  );
  if (!registrationSheet || !attendanceSheet) {
    throw new Error('등록 새가족 또는 교육 출석 응답 시트를 찾을 수 없습니다.');
  }

  const registrationRows = registrationSheet.getLastRow() > 1
    ? registrationSheet.getRange(
        2, 1, registrationSheet.getLastRow() - 1,
        Math.max(registrationSheet.getLastColumn(), 14)
      ).getValues()
    : [];
  const attendanceRows = attendanceSheet.getLastRow() > 1
    ? attendanceSheet.getRange(
        2, 1, attendanceSheet.getLastRow() - 1,
        Math.max(attendanceSheet.getLastColumn(), 10)
      ).getValues()
    : [];

  const registrationNameCounts = new Map();
  const identityCounts = new Map();
  registrationRows.forEach(function (row) {
    const owner = registrationCorrectionOwner_(row);
    if (owner) {
      const identity = JSON.stringify(owner);
      identityCounts.set(identity, (identityCounts.get(identity) || 0) + 1);
    }
    const key = normalizeRegistrationName_(row[5]);
    if (key) registrationNameCounts.set(
      key, (registrationNameCounts.get(key) || 0) + 1
    );
  });

  const attendanceRecords = attendanceRows.map(function (row, index) {
    const timestamp = parseRegistrationDate_(row[0]);
    const timestampMs = timestamp ? timestamp.getTime() : 0;
    let group = normalizeAttendanceGroupForRegistration_(row[8]);
    let team = normalizeAttendanceTeamForRegistration_(row[9]);
    if (configuration && timestamp) {
      const historical = readOrgConfiguration_(timestamp);
      const submittedGroup = findOrgGroup_(historical, row[8]);
      const currentGroup = submittedGroup && (submittedGroup.id ?
        configuration.groups.find(function (group) { return group.id === submittedGroup.id; }) :
        findOrgGroup_(configuration, submittedGroup.key));
      const suppliedTeam = String(row[9] || '').trim().normalize('NFC');
      const submittedTeam = submittedGroup && submittedGroup.teams.find(function (name) {
        return name === suppliedTeam || name + '(' + submittedGroup.label + ')' === suppliedTeam;
      });
      const confirmed = currentGroup && submittedTeam && currentGroup.teams.includes(submittedTeam);
      group = confirmed ? currentGroup.key : '';
      team = confirmed ? submittedTeam : '';
    }
    return {
      sourceRow: index + 2,
      timestamp: timestamp,
      timestampMs: timestampMs,
      week: Number(String(row[2] || '').replace(/[^0-9]/g, '')),
      name: String(row[4] || '').trim(),
      nameKey: configuration ? fullRegistrationNameKey_(row[4]) : normalizeRegistrationName_(row[4]),
      phone: formatRegistrationPhone_(row[5]),
      phoneKey: normalizeRegistrationPhone_(row[5]),
      group: group,
      team: team
    };
  }).filter(function (item) {
    return item.timestamp && item.nameKey;
  }).sort(function (a, b) {
    return b.timestampMs - a.timestampMs || a.sourceRow - b.sourceRow;
  });

  const attendanceByName = new Map();
  const attendanceByPhone = new Map();
  attendanceRecords.forEach(function (record) {
    if (!attendanceByName.has(record.nameKey)) {
      attendanceByName.set(record.nameKey, []);
    }
    attendanceByName.get(record.nameKey).push(record);
    if (record.phoneKey) {
      if (!attendanceByPhone.has(record.phoneKey)) {
        attendanceByPhone.set(record.phoneKey, []);
      }
      attendanceByPhone.get(record.phoneKey).push(record);
    }
  });

  const properties = PropertiesService.getScriptProperties();
  const storedStates = properties.getProperties();
  const pendingStates = {};
  const result = {
    registrations: 0,
    matched: 0,
    unmatched: 0,
    changes: [],
    protected: [],
    review: [],
    dryRun: Boolean(options.dryRun)
  };

  registrationRows.forEach(function (row, index) {
    const registrationRow = index + 2;
    const no = String(row[0] || '').trim();
    const currentName = String(row[5] || '').trim();
    const currentNameKey = configuration ? fullRegistrationNameKey_(currentName) : normalizeRegistrationName_(currentName);
    const currentPhoneKey = normalizeRegistrationPhone_(row[9]);
    if (!currentNameKey && !currentPhoneKey) return;
    result.registrations += 1;

    const state = resolveRegistrationCorrectionState_(
      row, registrationRow, storedStates, identityCounts, registrationNameCounts
    );
    if (state.error) {
      result.review.push({ registrationRow: registrationRow, name: currentName,
        reason: state.error });
      result.unmatched += 1;
      return;
    }
    const stateKey = state.key;
    const savedState = state.value;
    let match = null;
    let strategy = '';
    let affiliationNeedsReview = false;

    if (configuration) {
      const exact = (attendanceByName.get(currentNameKey) || []).filter(function (item) {
        return currentPhoneKey && currentPhoneKey === item.phoneKey && [1, 2, 3, 4].includes(item.week);
      });
      const firstWeekResponses = new Map();
      exact.slice().sort(function (a, b) {
        return a.timestampMs - b.timestampMs || a.sourceRow - b.sourceRow;
      }).forEach(function (item) {
        if (!firstWeekResponses.has(item.week)) firstWeekResponses.set(item.week, item);
      });
      const eligible = exact.filter(function (item) {
        return firstWeekResponses.get(item.week) === item;
      });
      match = eligible.find(function (item) { return item.group && item.team; }) || null;
      if (eligible[0] && (!eligible[0].group || !eligible[0].team)) {
        affiliationNeedsReview = true;
        result.review.push({
          registrationRow: registrationRow,
          name: currentName,
          reason: '가장 최근 응답의 군·팀 조합을 확인할 수 없음'
        });
      }
      if (!exact.length && (attendanceByName.has(currentNameKey) || attendanceByPhone.has(currentPhoneKey))) {
        result.review.push({
          registrationRow: registrationRow,
          name: currentName,
          reason: '이름·전화번호가 모두 일치하는 교육 출석을 찾지 못함'
        });
      }
      strategy = '이름+전화번호와 확인된 군·팀';
    } else if (savedState.sourceNameKey &&
        attendanceByName.has(savedState.sourceNameKey)) {
      match = attendanceByName.get(savedState.sourceNameKey)[0];
      strategy = '이전 자동매칭 이름';
    } else if (currentNameKey &&
               attendanceByName.has(currentNameKey)) {
      const nameMatches = attendanceByName.get(currentNameKey);
      const nameAndPhoneMatches = currentPhoneKey
        ? nameMatches.filter(function (item) {
            return item.phoneKey === currentPhoneKey;
          })
        : [];
      if (nameAndPhoneMatches.length > 0) {
        match = nameAndPhoneMatches[0];
        strategy = '이름+전화번호';
      } else if (registrationNameCounts.get(currentNameKey) === 1) {
        match = nameMatches[0];
        strategy = '고유 이름';
      } else {
        result.review.push({
          registrationRow: registrationRow,
          name: currentName,
          reason: '동명이인이 있어 전화번호까지 일치하는 교육 출석을 찾지 못함'
        });
      }
    } else if (currentPhoneKey &&
               attendanceByPhone.has(currentPhoneKey)) {
      const phoneMatches = attendanceByPhone.get(currentPhoneKey);
      result.review.push({
        registrationRow: registrationRow,
        name: currentName,
        reason: '전화번호는 같지만 이름이 달라 자동 수정하지 않음: ' +
          phoneMatches[0].name
      });
    }

    if (!match) {
      result.unmatched += 1;
      return;
    }
    result.matched += 1;

    // 이름은 자동으로 고치지 않는다. 등록 명단의 이름과 교육 출석 이름이 다르면
    // 사람이 어느 쪽이 맞는지 확인해야 하므로 검토 내역으로만 보고한다(REQ-REG-001).
    if (normalizeRegistrationName_(currentName) !==
        normalizeRegistrationName_(match.name)) {
      result.review.push({
        registrationRow: registrationRow,
        name: currentName || match.name,
        reason: '등록 명단 이름이 교육 출석 이름(' + match.name +
          ')과 달라 자동 수정하지 않음'
      });
    }

    const fields = registrationCorrectionFields_(row, match, configuration);
    const affiliationProtected = configuration && fields.slice(0, 2).some(function (field) {
      const previous = savedState.fields[field.key];
      return previous && field.latest &&
        field.normalize(field.current) !== field.normalize(field.latest) &&
        (previous.protected || field.normalize(field.current) !== field.normalize(previous.lastAutoValue));
    });

    let stateChanged = state.migrated;
    fields.forEach(function (field) {
      if (!field.latest ||
          field.normalize(field.current) === field.normalize(field.latest)) {
        return;
      }

      const fieldState = savedState.fields[field.key] || null;
      if (field.key === 'service' && (affiliationNeedsReview || (!fieldState && field.current))) return;
      if (fieldState && fieldState.protected) {
        result.protected.push({
          registrationRow: registrationRow,
          name: currentName,
          field: field.label,
          currentValue: field.current,
          educationValue: field.latest,
          reason: '사용자가 자동 수정 후 직접 변경하여 보호됨'
        });
        return;
      }

      if (fieldState &&
          field.normalize(field.current) !==
            field.normalize(fieldState.lastAutoValue)) {
        result.protected.push({
          registrationRow: registrationRow,
          name: currentName,
          field: field.label,
          currentValue: field.current,
          educationValue: field.latest,
          reason: '자동 수정값과 달라 수동 수정으로 판단해 보호'
        });
        if (!options.dryRun) {
          fieldState.protected = true;
          fieldState.manualValue = field.current;
          fieldState.protectedAt = new Date().toISOString();
          savedState.fields[field.key] = fieldState;
          stateChanged = true;
        }
        return;
      }

      if (affiliationProtected && field.key !== 'phone') {
        result.protected.push({
          registrationRow: registrationRow,
          name: currentName,
          field: field.label,
          currentValue: field.current,
          educationValue: field.latest,
          reason: '군·팀 중 보호된 값이 있어 조합을 함께 보존함'
        });
        return;
      }

      result.changes.push({
        registrationRow: registrationRow,
        no: no,
        name: currentName || match.name,
        field: field.label,
        before: field.current || '(빈값)',
        after: field.latest,
        matchStrategy: strategy,
        attendanceRow: match.sourceRow,
        attendanceAt: Utilities.formatDate(
          match.timestamp, 'Asia/Seoul', 'yyyy-MM-dd HH:mm:ss'
        )
      });

      if (!options.dryRun) {
        const targetCell = registrationSheet.getRange(registrationRow, field.column);
        if (field.normalize(targetCell.getValue()) !== field.normalize(field.current)) {
          throw new Error('등록 명단 값이 처리 중 바뀌었습니다. 다시 미리보기 후 실행하세요.');
        }
        targetCell.setValue(field.latest);
        SpreadsheetApp.flush();
        if (field.normalize(targetCell.getValue()) !== field.normalize(field.latest)) {
          throw new Error('등록 보정 저장값 확인에 실패했습니다. 실행을 중단합니다.');
        }
        savedState.fields[field.key] = {
          previousValue: field.current,
          lastAutoValue: field.latest,
          protected: false,
          updatedAt: new Date().toISOString()
        };
        stateChanged = true;
      }
    });

    if (!options.dryRun && stateChanged) {
      savedState.sourceNameKey = normalizeRegistrationName_(match.name);
      savedState.sourcePhoneKey = match.phoneKey;
      pendingStates[stateKey] = JSON.stringify(savedState);
    }
  });

  if (!options.dryRun) {
    if (Object.keys(pendingStates).length) {
      properties.setProperties(pendingStates);
    }
    SpreadsheetApp.flush();
  }
  return result;
}

/**
 * 등록 명단에서 자동 보정할 항목을 정의한다.
 *
 * 이름은 여기에 넣지 않는다 — 이름이 다르면 사람이 확인해야 하므로
 * `reconcileRegistrationWithLatestAttendance_`가 검토 내역으로 보고한다(REQ-REG-001).
 */
function registrationCorrectionFields_(row, match, configuration) {
  const fields = [
      {
        key: 'group', label: '군', column: 4,
        current: String(row[3] || '').trim(), latest: match.group,
        normalize: function (value) {
          return (configuration ? registrationGroupKey_(value, configuration) : '') || String(value || '').trim();
        }
      },
      {
        key: 'team', label: '팀', column: 5,
        current: String(row[4] || '').trim(), latest: match.team,
        normalize: function (value) { return String(value || '').trim(); }
      },
      {
        key: 'phone', label: '전화번호', column: 10,
        current: formatRegistrationPhone_(row[9]), latest: match.phone,
        normalize: normalizeRegistrationPhone_
      }
    ];
  // 연도를 알 수 없는 입력은 과거 설정을 확정할 수 없다.
  const rawDate = row[1];
  const dateText = String(rawDate || '').trim();
  const rawGroup = String(row[3] || '').trim();
  if (!configuration || ['스스로', '군배정필요'].includes(rawGroup) ||
      String(row[10] || '').trim() === '스스로' ||
      /^\d{1,2}\/\d{1,2}$/.test(dateText)) return fields;
  const day = dateText.match(/^(\d{4})\s*[-./]\s*(\d{1,2})\s*[-./]\s*(\d{1,2})\.?$/);
  const date = day
    ? new Date(day[1] + '-' + day[2].padStart(2, '0') + '-' + day[3].padStart(2, '0') + 'T00:00:00+09:00')
    : parseRegistrationDate_(rawDate);
  const historical = date && Number.isFinite(date.getTime()) ? readOrgConfiguration_(date) : null;
  if (!historical) return fields;
  const agreedGroup = findOrgGroup_(configuration, match.group);
  const historicalGroup = agreedGroup && (agreedGroup.id
    ? historical.groups.find(function (group) { return group.id === agreedGroup.id; })
    : findOrgGroup_(historical, agreedGroup.key));
  const service = historicalGroup ? findOrgTeamService_(historical, historicalGroup.key, match.team) : '';
  if (service) {
    fields.push({
      key: 'service', label: '예배', column: 3,
      current: String(row[2] || '').trim(), latest: service,
      normalize: function (value) { return String(value || '').trim().replace(/부$/, ''); }
    });
  }
  return fields;
}

// 순번은 명단 정렬 때 바뀐다. 자동 보정하지 않는 이름·등록일로 상태 소유자를 구분한다.
function registrationCorrectionOwner_(row) {
  const nameKey = normalizeRegistrationName_(row[5]);
  const rawDate = row[1];
  if (!nameKey || !rawDate) return null;
  const text = String(rawDate).trim();
  const short = text.match(/^(\d{1,2})\/(\d{1,2})$/);
  let dateKey;
  if (short) {
    const month = Number(short[1]), day = Number(short[2]);
    const probe = new Date(2000, month - 1, day);
    if (probe.getMonth() !== month - 1 || probe.getDate() !== day) return null;
    // 연도 없는 입력은 실행 연도가 바뀌어도 같은 키를 쓴다.
    dateKey = 'month-day:' + month + '/' + day;
  } else {
    const date = parseRegistrationDate_(rawDate);
    if (!date) return null;
    dateKey = Utilities.formatDate(date, 'Asia/Seoul', 'yyyy-MM-dd');
  }
  return { nameKey: nameKey, dateKey: dateKey };
}

function readOwnedRegistrationState_(raw) {
  try {
    const value = JSON.parse(raw);
    if (!value || !value.fields || typeof value.fields !== 'object' ||
        Array.isArray(value.fields)) return null;
    return value;
  } catch (error) { return null; }
}

function registrationStateHasPhone_(value, phone) {
  if (!phone || !value) return false;
  const phoneState = value.fields.phone || {};
  return [value.sourcePhoneKey, phoneState.lastAutoValue, phoneState.manualValue]
    .map(normalizeRegistrationPhone_).filter(Boolean).indexOf(phone) >= 0;
}

function resolveRegistrationCorrectionState_(row, rowNumber, stored, counts, nameCounts) {
  const owner = registrationCorrectionOwner_(row);
  const blocked = { error: '자동 보정 상태의 소유자 확인 필요: 기존 상태를 보존하고 수정하지 않음' };
  if (!owner || counts.get(JSON.stringify(owner)) !== 1) {
    return { error: '이름·등록일이 없거나 같은 식별값이 여러 명이므로 자동 수정하지 않음' };
  }
  const prefix = REGISTRATION_AUTOMATION.correctionStatePrefix;
  const key = prefix + 'V2_' + encodeURIComponent(JSON.stringify(owner));
  if (Object.prototype.hasOwnProperty.call(stored, key)) {
    const value = readOwnedRegistrationState_(stored[key]);
    if (!value || value.version !== 2 || !value.owner ||
        value.owner.nameKey !== owner.nameKey || value.owner.dateKey !== owner.dateKey ||
        (value.sourceNameKey && value.sourceNameKey !== owner.nameKey)) return blocked;
    return { key: key, value: value, migrated: false };
  }

  const legacyKey = prefix + (String(row[0] || '').trim() || ('ROW_' + rowNumber));
  const phone = normalizeRegistrationPhone_(row[9]);
  const related = Object.keys(stored).filter(function (candidateKey) {
    if (!candidateKey.startsWith(prefix)) return false;
    const value = readOwnedRegistrationState_(stored[candidateKey]);
    return candidateKey === legacyKey || (value &&
      (value.sourceNameKey === owner.nameKey ||
       (value.owner && value.owner.nameKey === owner.nameKey) ||
       registrationStateHasPhone_(value, phone)));
  }).map(function (candidateKey) {
    return { key: candidateKey, value: readOwnedRegistrationState_(stored[candidateKey]) };
  });
  if (!related.length) return { key: key, value: { version: 2, owner: owner, fields: {} }, migrated: false };

  // 날짜가 달라진 v2 상태나 손상된 기존 상태를 신규 상태로 만들어 덮지 않는다.
  if (related.some(function (item) { return !item.value || item.key.startsWith(prefix + 'V2_'); })) return blocked;
  const sameName = related.filter(function (item) { return item.value.sourceNameKey === owner.nameKey; });
  if (sameName.length !== 1 || nameCounts.get(owner.nameKey) !== 1 || !phone) return blocked;
  const previous = sameName[0].value;
  if (!registrationStateHasPhone_(previous, phone)) return blocked;
  previous.version = 2;
  previous.owner = owner;
  // 기존 키는 지우지 않는다. 보호값을 그대로 복사하고 새 키만 추가한다.
  return { key: key, value: previous, migrated: true };
}

function parseRegistrationCorrectionState_(value) {
  if (!value) return { fields: {} };
  try {
    const parsed = JSON.parse(value);
    if (!parsed.fields || typeof parsed.fields !== 'object') {
      parsed.fields = {};
    }
    return parsed;
  } catch (error) {
    return { fields: {} };
  }
}

function normalizeAttendanceGroupForRegistration_(value) {
  const text = String(value || '').trim();
  if (!text || text.includes('모르겠')) return '';
  const group = text.charAt(0);
  return REGISTRATION_AUTOMATION.groups.includes(group) ? group : '';
}

function normalizeAttendanceTeamForRegistration_(value) {
  const text = String(value || '').trim();
  if (!text || text.includes('모르겠')) return '';
  return text.split('(')[0].trim();
}

function maskRegistrationPhone_(value) {
  const phone = normalizeRegistrationPhone_(value);
  if (phone.length < 7) return '번호 확인 필요';
  return phone.slice(0, 3) + '-****-' + phone.slice(-4);
}

function createDetailedRegistrationMaintenanceText_(result, label) {
  const correction = result.reconciliation;
  const reviewCount = correction.review.length +
    result.dashboard.review.length + ((result.visitors || {}).review || []).length;
  const changeLabel = result.dryRun || !result.autoCorrectionEnabled
    ? '변경 예정' : '자동 수정';

  let text = '';
  text += '[실행 정보]\n';
  text += '구분: ' + label + '\n';
  text += '실제 반영 여부: ' +
    (result.dryRun ? '미리보기(시트 변경 없음)' : '실제 반영') + '\n';
  text += '교육 출석 기준 자동 보정: ' +
    (result.autoCorrectionEnabled ? '활성' : '테스트 중(비활성)') + '\n\n';

  text += '[등록 정보 자동 보정]\n';
  text += '등록자 확인: ' + correction.registrations + '명\n';
  text += '교육 출석 매칭: ' + correction.matched + '명\n';
  text += '교육 출석 미매칭: ' + correction.unmatched + '명\n';
  text += changeLabel + ': ' + correction.changes.length + '건\n';
  text += '수동 수정 보호: ' + correction.protected.length + '건\n';
  text += '매칭 검토 필요: ' + correction.review.length + '건\n\n';

  if (correction.changes.length) {
    text += '[' + changeLabel + ' 상세]\n';
    correction.changes.slice(0, 100).forEach(function (item) {
      text += '- 등록 ' + item.registrationRow + '행 / ' + item.name +
        ' / ' + item.field + ': ' + item.before + ' → ' + item.after +
        ' / 근거: 교육 출석 ' + item.attendanceAt +
        ' (' + item.matchStrategy + ')\n';
    });
    text += '\n';
  }

  text += '[군 현황판]\n';
  text += '현황판 배치 인원: ' + result.dashboard.processed +
    '명' + (result.dashboard.verification && result.dashboard.verification.matched ? ' (누락 없음)' : '') + '\n';
  text += '미배정 열 인원: ' + (result.dashboard.unassigned || 0) +
    '명 (군을 확정하지 못했지만 현황판에는 이름이 있습니다)\n';
  text += '출력 행 수: ' + result.dashboard.outputRows +
    '행 (인원 수가 아닌 화면 배치 행 수)\n';
  text += '인원 대조: ' + result.dashboard.verification.message + '\n';
  text += '검토 필요: ' + result.dashboard.review.length + '건\n\n';

  const attention = result.dashboard.attention || [];
  if (attention.length) {
    text += '[스스로 등록·군 미배정 명단]\n';
    text += '아래 인원은 담당자가 군을 정해 줘야 합니다.\n';
    attention.forEach(function (item) {
      const servicePart = item.service === '미상'
        ? '예배 구분 미상' : item.service + '부';
      text += '- [' + item.kind + '] ' + item.date + ' ' + servicePart +
        ' / 등록 ' + item.row + '행 / ' + item.name +
        ' / 군 표기: ' + item.group +
        (item.introducer ? ' / 소개자: ' + item.introducer : '') + '\n';
    });
    text += '\n';
  }

  text += visitorMaintenanceText_(result.visitors);

  if (reviewCount) {
    text += '[검토 필요 상세]\n';
    correction.review.concat(
      result.dashboard.review, (result.visitors || {}).review || []
    ).slice(0, 100).forEach(function (item) {
      text += '- 등록 ' + (item.registrationRow || item.row || '?') +
        '행 / ' + (item.name || '이름 없음') +
        ' / ' + item.reason + '\n';
    });
  }

  text += '\n등록 시트: https://docs.google.com/spreadsheets/d/' +
    REGISTRATION_AUTOMATION.registrationSpreadsheetId + '/edit#gid=0\n';
  text += '교육 출석 시트: https://docs.google.com/spreadsheets/d/' +
    REGISTRATION_AUTOMATION.attendanceSpreadsheetId +
    '/edit#gid=679249123\n';
  return text;
}

function createDetailedRegistrationMaintenanceHtml_(result, label) {
  const correction = result.reconciliation;
  const reviewItems = correction.review.concat(
    result.dashboard.review, (result.visitors || {}).review || []
  );
  const changeLabel = result.dryRun || !result.autoCorrectionEnabled
    ? '변경 예정' : '자동 수정';

  let html = '<div style="max-width:980px;margin:0 auto;' +
    'font-family:Malgun Gothic,Arial,sans-serif;color:#1f2937">';
  html += '<h2 style="margin-bottom:8px">새가족 자동화 상세 결과</h2>';
  html += '<p style="margin-top:0;color:#6b7280">' +
    escapeRegistrationHtml_(label) + ' · ' +
    (result.dryRun ? '미리보기(시트 변경 없음)' : '실제 반영') +
    '</p>';

  html += '<h3>1. 등록 정보 자동 보정</h3>';
  html += createRegistrationSummaryTable_([
    ['등록자', correction.registrations + '명'],
    ['교육 출석 매칭', correction.matched + '명'],
    ['미매칭', correction.unmatched + '명'],
    [changeLabel, correction.changes.length + '건'],
    ['수동 수정 보호', correction.protected.length + '건'],
    ['매칭 검토', correction.review.length + '건']
  ]);

  if (correction.changes.length) {
    html += '<h4>' + changeLabel + ' 상세</h4>';
    html += '<table style="width:100%;border-collapse:collapse;font-size:13px">';
    html += '<tr style="background:#eef2ff"><th>등록 행</th><th>이름</th>' +
      '<th>항목</th><th>기존 값</th><th>교육 최신 값</th>' +
      '<th>판단 근거</th></tr>';
    correction.changes.slice(0, 100).forEach(function (item) {
      html += '<tr>' +
        createRegistrationTableCell_(item.registrationRow) +
        createRegistrationTableCell_(item.name) +
        createRegistrationTableCell_(item.field) +
        createRegistrationTableCell_(item.before) +
        createRegistrationTableCell_(item.after) +
        createRegistrationTableCell_(
          item.attendanceAt + ' / ' + item.matchStrategy
        ) + '</tr>';
    });
    html += '</table>';
  }

  html += '<h3>2. 군 현황판</h3>';
  const verification = result.dashboard.verification;
  html += createRegistrationSummaryTable_([
    ['등록 명단', verification.registrationPeople + '명'],
    ['현황판 기록', verification.renderedNames + '명'],
    ['미배정 열', (result.dashboard.unassigned || 0) + '명'],
    ['출력 행', result.dashboard.outputRows + '행']
  ]);
  html += '<p style="padding:10px;border-radius:6px;background:' +
    (verification.matched ? '#ecfdf5' : '#fef2f2') + ';border:1px solid ' +
    (verification.matched ? '#a7f3d0' : '#fecaca') + '">' +
    (verification.matched ? '✅ ' : '⚠️ ') +
    escapeRegistrationHtml_(verification.message) + '</p>';
  html += '<p style="color:#6b7280;font-size:13px">군 배정은 4부·5부를 나누지 않고 ' +
    '하나의 군 열에 모읍니다. "스스로"만 4부·5부 열로 나눠 표시합니다. ' +
    '군을 확정하지 못한 사람도 <b>미배정</b> 열에 이름이 남으므로 현황판에서 누락되지 ' +
    '않습니다. 출력 행 수는 인원 수가 아니라 날짜별 최대 인원을 맞춘 화면 배치 행 수입니다.</p>';

  const attentionItems = result.dashboard.attention || [];
  if (attentionItems.length) {
    html += '<h3>3. 스스로 등록·군 미배정 명단</h3>';
    html += '<p style="color:#6b7280;font-size:13px">아래 ' +
      attentionItems.length + '명은 담당자가 군을 정해 줘야 합니다.</p>';
    html += '<table style="width:100%;border-collapse:collapse;font-size:13px">';
    html += '<tr style="background:#ecfeff"><th>구분</th><th>등록일</th>' +
      '<th>예배</th><th>등록 행</th><th>이름</th><th>군 표기</th>' +
      '<th>소개자</th></tr>';
    attentionItems.slice(0, 100).forEach(function (item) {
      html += '<tr>' +
        createRegistrationTableCell_(item.kind) +
        createRegistrationTableCell_(item.date) +
        createRegistrationTableCell_(item.service) +
        createRegistrationTableCell_(item.row) +
        createRegistrationTableCell_(item.name) +
        createRegistrationTableCell_(item.group) +
        createRegistrationTableCell_(item.introducer || '-') + '</tr>';
    });
    html += '</table>';
  }

  html += visitorMaintenanceHtml_(result.visitors);

  if (reviewItems.length) {
    html += '<h3>4. 검토 필요 상세</h3>';
    html += '<table style="width:100%;border-collapse:collapse;font-size:13px">';
    html += '<tr style="background:#fff7ed"><th>행</th><th>이름</th><th>사유</th></tr>';
    reviewItems.slice(0, 100).forEach(function (item) {
      html += '<tr>' +
        createRegistrationTableCell_(
          item.registrationRow || item.row || '?'
        ) +
        createRegistrationTableCell_(item.name || '이름 없음') +
        createRegistrationTableCell_(item.reason) + '</tr>';
    });
    html += '</table>';
  }

  html += '<p style="margin-top:24px"><a href="https://docs.google.com/spreadsheets/d/' +
    REGISTRATION_AUTOMATION.registrationSpreadsheetId +
    '/edit#gid=0">등록 새가족 시트 열기</a> · ' +
    '<a href="https://docs.google.com/spreadsheets/d/' +
    REGISTRATION_AUTOMATION.attendanceSpreadsheetId +
    '/edit#gid=679249123">교육 출석 시트 열기</a></p>';
  return html + '</div>';
}

function createRegistrationSummaryTable_(items) {
  let html = '<table style="width:100%;border-collapse:collapse;margin:8px 0 16px">';
  html += '<tr>';
  items.forEach(function (item) {
    html += '<td style="padding:12px 8px;border:1px solid #dbeafe;' +
      'background:#eff6ff;text-align:center"><div style="font-size:12px;' +
      'color:#6b7280">' + escapeRegistrationHtml_(item[0]) +
      '</div><div style="font-size:19px;font-weight:700;margin-top:4px">' +
      escapeRegistrationHtml_(item[1]) + '</div></td>';
  });
  return html + '</tr></table>';
}

function createRegistrationTableCell_(value) {
  return '<td style="padding:8px;border:1px solid #e5e7eb;text-align:center">' +
    escapeRegistrationHtml_(value) + '</td>';
}

/**
 * 등록 메일의 관리자 수신자·테스트 수신자(REQ-ORGSETTINGS-006).
 * 설정 파일의 운영 연락처 탭을 실행마다 한 번 읽고, 없으면 위 설정 객체 값을 쓴다.
 */
function registrationContacts_() {
  const defaults = {
    registrationAdmins: REGISTRATION_AUTOMATION.productionAdminRecipients,
    testRecipient: [REGISTRATION_AUTOMATION.testRecipient]
  };
  const details = typeof readOperationalContacts_ === 'function' ? readOperationalContacts_(defaults) : null;
  return {
    admins: (details ? details.registrationAdmins.values : defaults.registrationAdmins).slice(),
    testRecipient: details ? details.testRecipient.values[0] : REGISTRATION_AUTOMATION.testRecipient,
    details: details
  };
}

function registrationAdminRecipients_() {
  return registrationContacts_().admins;
}

function registrationTestRecipient_() {
  return registrationContacts_().testRecipient;
}

function registrationMailRecipients_(route, forceTestRecipient, settings, group, legacy) {
  const contacts = registrationContacts_();
  if (forceTestRecipient || REGISTRATION_AUTOMATION.mode !== 'PRODUCTION') return [contacts.testRecipient];
  const existing = legacy || (route === 'REG_MAINTENANCE' ? [contacts.testRecipient] : contacts.admins);
  const snapshot = settings === undefined ? registrationMailSnapshot_(forceTestRecipient) : settings;
  return snapshot ? resolveMailRecipients_(snapshot, route, group || '', existing) : existing;
}

function registrationMailSnapshot_(forceTestRecipient) {
  return !forceTestRecipient && REGISTRATION_AUTOMATION.mode === 'PRODUCTION' &&
    typeof readMailRoutes_ === 'function' ?
      (typeof readRuntimeMailRoutes_ === 'function' ? readRuntimeMailRoutes_() : readMailRoutes_()) : null;
}

function registrationMailDate_() {
  return Utilities.formatDate(new Date(), 'Asia/Seoul', 'yyyy-MM-dd');
}

/** 편집기에서 실행한다. 운영 연락처의 출처와 개수만 실행 로그에 남기고 메일은 보내지 않는다. */
function showRegistrationContacts() {
  const contacts = registrationContacts_();
  const text = contacts.details
    ? describeOperationalContacts_(contacts.details, ['registrationAdmins', 'testRecipient'])
    : '운영 연락처 읽기 코드가 없어 설정 객체 값을 씁니다.';
  console.log('운영 연락처 확인\n' + text);
  return text;
}

function sendRegistrationEmail_(message) {
  // run*Test 계열은 현재 모드와 무관하게 테스트 수신자 한 명으로 고정합니다.
  const testRecipient = registrationTestRecipient_();
  const testOnly = Boolean(message.forceTestRecipient) ||
    REGISTRATION_AUTOMATION.mode !== 'PRODUCTION';
  const recipients = testOnly
    ? [testRecipient]
    : (message.recipients || []);

  const unique = Array.from(new Set(recipients.map(String).map(function (value) {
    return value.trim();
  }).filter(Boolean)));

  // 운영 발송인데 받을 사람이 없으면 보내지 않는다. 빈 수신자로 MailApp을 부르면 실행 전체가 실패한다.
  if (!testOnly && unique.length === 0) {
    console.log('수신자가 없어 메일을 보내지 않았습니다: ' + message.subject);
    return;
  }

  if (testOnly) {
    if (unique.length !== 1 ||
        unique[0].toLowerCase() !== String(testRecipient || '').trim().toLowerCase()) {
      throw new Error('테스트 메일 수신자 안전장치 위반');
    }
  }

  try {
    const data = {
      to: unique.join(','),
      subject: (testOnly ? '[TEST] ' : '') + message.subject,
      body: message.body || 'HTML 메일입니다.',
      htmlBody: message.htmlBody || undefined
    };
    if (!testOnly && message.delivery) mailRoutingSendOnce_(message.delivery, function () { MailApp.sendEmail(data); });
    else MailApp.sendEmail(data);
  } catch (error) {
    // 메일 서비스 오류 문구에 주소가 들어갈 수 있어 지우고 다시 알린다(REQ-ORGSETTINGS-006).
    const detail = String(error && error.message || error);
    throw new Error('메일 발송에 실패했습니다(수신자 ' + unique.length + '명)' +
      (detail.indexOf('@') === -1 ? ': ' + detail : '. 서비스 오류 문구에 주소가 있어 생략했습니다.'));
  }
}

function withRegistrationLock_(callback) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) throw new Error('다른 등록 자동화가 실행 중입니다.');
  try {
    return callback();
  } finally {
    lock.releaseLock();
  }
}

function getRegistrationSpreadsheet_() {
  return SpreadsheetApp.openById(
    REGISTRATION_AUTOMATION.registrationSpreadsheetId
  );
}

/**
 * 실행 결과를 숨김 로그 시트에 최신순으로 남깁니다.
 * 운영 화면에는 보이지 않도록 항상 숨김 상태를 유지합니다.
 */
function writeRegistrationLog_(functionName, result) {
  const sheet = getHiddenLogSheet_(
    getRegistrationSpreadsheet_(),
    REGISTRATION_AUTOMATION.logSheetName,
    ['실행시각', '함수', '모드', '자동보정', '수동보호',
      '보정검토', '현황인원', '현황출력행', '현황검토']
  );
  const correction = result.reconciliation ||
    { changes: [], protected: [], review: [] };

  if (sheet.getLastRow() > 1) sheet.insertRowAfter(1);
  sheet.getRange(2, 1, 1, 9).setValues([[
    new Date(), functionName, REGISTRATION_AUTOMATION.mode,
    correction.changes.length, correction.protected.length,
    correction.review.length, result.dashboard.processed,
    result.dashboard.outputRows, result.dashboard.review.length
  ]]);
  sheet.getRange(2, 1).setNumberFormat('yyyy. MM. dd HH:mm:ss');
  return { logged: true };
}

/**
 * 로그 시트를 만들고 항상 숨김 상태로 유지합니다.
 * 활성 시트는 숨길 수 없으므로 다른 시트를 먼저 활성화합니다.
 */
function getHiddenLogSheet_(spreadsheet, name, headers) {
  let sheet = spreadsheet.getSheetByName(name);
  if (!sheet) {
    sheet = spreadsheet.insertSheet(name);
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    sheet.setFrozenRows(1);
    sheet.getRange(1, 1, 1, headers.length).setFontWeight('bold');
  }
  if (!sheet.isSheetHidden()) {
    const visibleOthers = spreadsheet.getSheets().filter(function (other) {
      return other.getSheetId() !== sheet.getSheetId() && !other.isSheetHidden();
    });
    if (visibleOthers.length) {
      spreadsheet.setActiveSheet(visibleOthers[0]);
      sheet.hideSheet();
    }
  }
  return sheet;
}

function ensureRegistrationRows_(sheet, requiredLastRow) {
  const missing = requiredLastRow - sheet.getMaxRows();
  if (missing > 0) sheet.insertRowsAfter(sheet.getMaxRows(), missing);
}

function addRegistrationIndex_(map, key, value) {
  if (!key) return;
  if (!map.has(key)) map.set(key, []);
  map.get(key).push(value);
}

function normalizeRegistrationPhone_(value) {
  return String(value || '').replace(/[^0-9]/g, '');
}

function fullRegistrationNameKey_(value) {
  return String(value || '').trim().normalize('NFC').replace(/\s+/g, '');
}

function normalizeRegistrationName_(value) {
  return String(value || '')
    .trim()
    .replace(/[A-Z]$/, '')
    .replace(/\s+/g, '');
}

function parseRegistrationDate_(value) {
  if (value instanceof Date && !isNaN(value.getTime())) return value;
  if (!value || String(value).trim() === '') return null;

  const text = String(value).trim();
  const short = text.match(/^(\d{1,2})\/(\d{1,2})$/);
  if (short) {
    const month = Number(short[1]);
    const day = Number(short[2]);
    return new Date(resolveRegistrationYear_(month), month - 1, day);
  }

  const date = new Date(text);
  return isNaN(date.getTime()) ? null : date;
}

/**
 * 'M/d' 표기는 연도가 없어 회기 기준으로 추정합니다.
 * 회기는 3월에 시작하므로 12월 값은 오늘이 12월이 아니면 전년도로 봅니다.
 * 연도를 고정하면 해가 바뀌는 순간 모든 날짜가 어긋나므로 오늘 기준으로 계산합니다.
 */
function resolveRegistrationYear_(month, today) {
  const base = today && typeof today.getFullYear === 'function'
    ? today
    : new Date();
  const currentYear = base.getFullYear();
  const currentMonth = base.getMonth() + 1;
  if (month === 12 && currentMonth !== 12) return currentYear - 1;
  return currentYear;
}

function escapeRegistrationHtml_(value) {
  // 숫자 0은 빈칸이 아니라 0으로 보여 준다.
  return String(value === null || value === undefined ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
