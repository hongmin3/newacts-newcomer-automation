/**
 * 교육 출석 자동화 - 안전한 증분 처리 버전
 *
 * 설치형 트리거는 EDUCATION_AUTOMATION.active가
 * true일 때만 시트를 수정합니다. 테스트 메일은 항상 한 주소로 제한됩니다.
 */
const EDUCATION_AUTOMATION = Object.freeze({
  active: true,
  mode: 'PRODUCTION',
  testRecipient: 'ksj747172@gmail.com',
  productionRecipients: [
    'ksj747172@gmail.com',
    'kimth6805@gmail.com',
    'rayo072@naver.com'
  ],
  masterSpreadsheetId: '1EEIAL39SgRtO1JTe8zpZ4qDMCf_qF-bfrtxn6jfpLgg',
  masterSheetName: '교육 출석 현황',
  sourceSpreadsheetId: '1PKQY3wVgSpk6SqJa9dCyCAV54CIzZF03d-ePReFGwxs',
  sourceSheetName: '설문지 응답 시트1',
  logSheetName: '자동화 로그',
  cursorProperty: 'EDUCATION_LAST_RESPONSE_AT',
  legacyCursorProperty: 'EDUCATION_LAST_RESPONSE_ROW',
  serviceCutoffMinutes: 13 * 60 + 30
});

/**
 * 설치형 트리거 진입점.
 * active=false이면 아무 데이터도 수정하지 않습니다.
 */
function processPendingAttendanceTrigger() {
  if (!EDUCATION_AUTOMATION.active) {
    console.log('교육 자동화가 비활성 상태라 실행하지 않았습니다.');
    return;
  }
  return watchEducationRun_('EDUCATION_UPDATE', function () {
    return withEducationLock_(function () {
      return processPendingAttendance_({ dryRun: false, sendEmail: true });
    });
  });
}

/** 운영 예약 실행만 성공 기록과 멈춤 확인을 한다(REQ-WATCH-001). */
function watchEducationRun_(jobKey, run) {
  return EDUCATION_AUTOMATION.mode === 'PRODUCTION'
    ? withRunWatch_(jobKey, run, sendEducationEmail_) : run();
}

/**
 * 기존 트리거/수동 실행 호환용 이름.
 */
function main() {
  return processPendingAttendanceTrigger();
}

/**
 * 2026-09-19 결정: 교육 출석 반영은 화요일 하루 한 번이면 충분하므로 금요일의
 * `main` 클록 트리거를 삭제한다.
 *
 * 삭제 대상은 handler가 `main`인 CLOCK 트리거 중 요일이 FRIDAY인 것뿐이다.
 * 화요일 등 나머지 트리거는 건드리지 않으며, 이미 없으면 삭제 목록이 비어 있다
 * (여러 번 실행해도 같은 결과).
 */
function removeFridayEducationTrigger() {
  const removed = [];
  const keptMainClockTriggers = [];
  for (const trigger of ScriptApp.getProjectTriggers()) {
    if (trigger.getHandlerFunction() !== 'main') continue;
    if (trigger.getTriggerSource() !== ScriptApp.TriggerSource.CLOCK) continue;
    let day = null;
    try {
      day = trigger.getDayOfWeek();
    } catch (error) {
      day = null;
    }
    if (day === ScriptApp.WeekDay.FRIDAY) {
      ScriptApp.deleteTrigger(trigger);
      removed.push({
        uniqueId: trigger.getUniqueId(),
        handler: trigger.getHandlerFunction(),
        day: 'FRIDAY'
      });
    } else {
      keptMainClockTriggers.push({
        uniqueId: trigger.getUniqueId(),
        handler: trigger.getHandlerFunction(),
        day: day === null ? 'UNKNOWN' : String(day)
      });
    }
  }
  const result = {
    removed: removed,
    keptMainClockTriggers: keptMainClockTriggers
  };
  console.log(JSON.stringify(result));
  return result;
}

/**
 * 실행 전 변경 예정 건수만 확인합니다. 시트/속성/메일을 변경하지 않습니다.
 */
function previewPendingAttendance() {
  return withEducationLock_(function () {
    const result = processPendingAttendance_({ dryRun: true, sendEmail: false });
    console.log(JSON.stringify(result));
    return result;
  });
}

/**
 * 사용자 승인 후에만 실행할 테스트 함수입니다.
 * 직전 일요일 응답을 검증하며 메일은 테스트 수신자 한 명에게만 보냅니다.
 */
function runEducationTest() {
  return withEducationLock_(function () {
    return processAttendanceForLastSunday_({
      dryRun: true, sendEmail: true, forceTestRecipient: true
    });
  });
}


/**
 * 직전 일요일 응답을 기준으로 상세 메일 내용을 만들되,
 * 시트·속성·메일은 변경하지 않습니다.
 */
function previewEducationDetailedReport() {
  return withEducationLock_(function () {
    const result = processAttendanceForLastSunday_({
      dryRun: true, sendEmail: false
    });
    const message = createEducationReportMessage_(
      result, '상세 메일 미리보기', { forceTestRecipient: true }
    );
    console.log(JSON.stringify({
      subject: message.subject,
      scanned: result.scanned,
      added: result.added,
      updated: result.updated,
      duplicates: result.duplicates.length,
      infoChanges: result.infoChanges.length,
      review: result.review.length,
      body: message.body
    }));
    return { result: result, message: message };
  });
}

/**
 * 최초 운영 전 현재 응답 마지막 행을 기준점으로 설정합니다.
 * 과거 응답은 다시 처리하지 않습니다.
 */
function initializeEducationCursor() {
  const sourceSheet = getEducationSourceSheet_();
  const latestTimestamp = getLatestEducationTimestamp_(sourceSheet);
  const properties = PropertiesService.getScriptProperties();

  properties.setProperty(
    EDUCATION_AUTOMATION.cursorProperty,
    String(latestTimestamp)
  );
  properties.deleteProperty(EDUCATION_AUTOMATION.legacyCursorProperty);
  console.log('교육 응답 기준 시각을 ' + latestTimestamp + '으로 설정했습니다.');
  return latestTimestamp;
}

/**
 * 기존 행 번호 커서를 시각 커서로 이전하면서 미처리 응답을 메일 없이 반영합니다.
 */
function migrateEducationCursorAndProcessPending() {
  return withEducationLock_(function () {
    return processPendingAttendance_({ dryRun: false, sendEmail: false });
  });
}

/**
 * 출석 반영을 끝낸 뒤에 보고 발송 오류를 알린다(REQ-EDU-004).
 * 지난 보고 한 통이 실패해도 새 응답 반영은 멈추지 않는다.
 */
function processPendingAttendance_(options) {
  const mailErrors = [];
  const result = processPendingAttendanceData_(Object.assign({}, options, { mailErrors: mailErrors }));
  if (result.initializationRequired && options.sendEmail && !options.dryRun) throw new Error(result.message);
  if (mailErrors.length) {
    throw new Error('출석 반영은 끝났지만 결과 보고 ' + mailErrors.length +
      '건을 보내지 못했습니다. 다음 실행에서 다시 보냅니다. ' + mailErrors[0].message);
  }
  return result;
}

function processPendingAttendanceData_(options) {
  if (options.sendEmail) {
    const settings = educationMailSnapshot_(options.forceTestRecipient);
    options = Object.assign({}, options, {
      mailSettings: settings,
      mailRecipients: educationMailRecipients_('EDUCATION_UPDATE', options.forceTestRecipient, settings)
    });
  }
  if (!options.dryRun) recoverEducationBatches_(options);
  const sourceSheet = getEducationSourceSheet_();
  const properties = PropertiesService.getScriptProperties();
  const cursorTime = getEducationCursorTime_(sourceSheet, properties);

  if (cursorTime === null) {
    const result = createEducationResult_();
    result.initializationRequired = true;
    result.dryRun = Boolean(options.dryRun);
    result.message = '처리 기준 시각이 없습니다. initializeEducationCursor를 먼저 실행하세요.';
    return result;
  }

  const data = sourceSheet.getDataRange().getValues();
  const rows = [];
  let latestTimestamp = cursorTime;

  for (let index = 1; index < data.length; index++) {
    const timestamp = parseEducationDate_(data[index][0]);
    if (!timestamp) continue;

    const timestampMs = timestamp.getTime();
    latestTimestamp = Math.max(latestTimestamp, timestampMs);
    if (timestampMs <= cursorTime) continue;

    rows.push({
      sourceRow: index + 1,
      timestampMs: timestampMs,
      values: data[index]
    });
  }

  if (!rows.length) {
    const result = createEducationResult_();
    result.dryRun = Boolean(options.dryRun);
    result.message = '새 응답이 없습니다.';
    return result;
  }

  // 원본 시트가 최신순이어도 1주차부터 차례대로 처리합니다.
  rows.sort(function (a, b) {
    return a.timestampMs - b.timestampMs || a.sourceRow - b.sourceRow;
  });

  if (options.dryRun) return processAttendanceRows_(rows, options);
  return queueEducationBatch_(rows, latestTimestamp, options);

}

/** 처리 기록은 교육 파일 안에만 저장하며, 공개 상태 조회에는 집계만 반환합니다. */
function readEducationBatches_() {
  const ss = SpreadsheetApp.openById(EDUCATION_AUTOMATION.masterSpreadsheetId);
  const sheet = ss.getSheetByName('교육 처리 기록');
  if (!sheet || sheet.getLastRow() < 2) return [];
  const groups = new Map();
  sheet.getRange(2, 1, sheet.getLastRow() - 1, 4).getValues().forEach(function (row, i) {
    if (!row[0]) return;
    if (!groups.has(row[0])) groups.set(row[0], { id: row[0], row: i + 2, status: row[1], chunks: [] });
    groups.get(row[0]).chunks[Number(row[2])] = row[3];
  });
  const records = Array.from(groups.values()).map(function (item) {
    item.data = JSON.parse(item.chunks.join(''));
    item.sheet = sheet;
    return item;
  });
  const batches = records.filter(function (r) {return r.status !== 'RESULT';});
  records.filter(function (r) {return r.status === 'RESULT';}).forEach(function (revision) {
    const batch = batches.find(function (b) {return b.row === revision.data.parent;});
    if (batch) batch.data.result = revision.data.result;
  });
  return batches;
}

function queueEducationBatch_(rows, cursor, options) {
  // 출석 쓰기 전에 보고 내용을 보관합니다. 중간에 끊겨도 기존 출석 칸은 재반영하지 않습니다.
  const result = processAttendanceRows_(rows, { dryRun: true, preserveIdentity: Boolean(options.preserveIdentity) });
  result.dryRun = false;
  const data = { rows: rows, cursor: cursor, result: result, preserveIdentity: Boolean(options.preserveIdentity) };
  const batch = appendEducationRecord_(data, 'PREPARED');
  resumeEducationBatch_(batch, options);
  return batch.data.result;
}

function appendEducationRecord_(data, status) {
  const json = JSON.stringify(data);
  const id = String(Date.now()) + ':' + String(Math.random());
  const chunks = [];
  for (let i = 0; i < json.length; i += 40000) {
    chunks.push([id, i === 0 ? status : '', chunks.length, json.slice(i, i + 40000)]);
  }
  const ss = SpreadsheetApp.openById(EDUCATION_AUTOMATION.masterSpreadsheetId);
  const sheet = getHiddenLogSheet_(ss, '교육 처리 기록', ['처리번호', '상태', '조각', '내용']);
  const row = sheet.getLastRow() + 1;
  ensureEducationRows_(sheet, row + chunks.length - 1);
  sheet.getRange(row, 1, chunks.length, 4).setValues(chunks);
  return {id: id, sheet: sheet, row: row, status: status, data: data};
}

function resumeEducationBatch_(batch, options) {
  function stage(value) {
    batch.sheet.getRange(batch.row, 2).setValue(value);
    batch.status = value;
  }
  if (batch.status === 'PREPARED') {
    const actual = processAttendanceRows_(batch.data.rows, {
      dryRun: false, preserveIdentity: batch.data.preserveIdentity
    });
    // 복구 사이에 명단이 바뀌었으면 실제 검토 결과가 최초 예상 성공보다 우선합니다.
    if (actual.review.length) {
      const rejected = new Set(actual.review.filter(function (r) {
        return !r.attendancePreserved;
      }).map(function (r) {return r.sourceRow;}));
      const reviewed = new Set(actual.review.map(function (r) {return r.sourceRow;}));
      const result = batch.data.result;
      result.addedDetails = result.addedDetails.filter(function (r) {return !rejected.has(r.sourceRow);});
      result.updatedDetails = result.updatedDetails.filter(function (r) {return !rejected.has(r.sourceRow);});
      result.added = result.addedDetails.length;
      result.updated = result.updatedDetails.length;
      result.infoChanges = result.infoChanges.filter(function (r) {return !rejected.has(r.sourceRow);});
      result.duplicates = result.duplicates.filter(function (r) {return !rejected.has(r.sourceRow);});
      result.review = result.review.filter(function (r) {return !reviewed.has(r.sourceRow);}).concat(actual.review);
      appendEducationRecord_({parent: batch.row, result: result}, 'RESULT');
    }
    stage('APPLIED');
  }
  if (batch.status === 'APPLIED') {
    const props = PropertiesService.getScriptProperties();
    if (batch.data.cursor !== null) {
      props.setProperty(EDUCATION_AUTOMATION.cursorProperty, String(Math.max(
        Number(props.getProperty(EDUCATION_AUTOMATION.cursorProperty)) || 0, batch.data.cursor
      )));
      props.deleteProperty(EDUCATION_AUTOMATION.legacyCursorProperty);
    }
    updateEducationReviews_(batch.data);
    writeEducationLog_('processPendingAttendanceTrigger', batch.data.result);
    props.setProperty('EDUCATION_LAST_APPLIED_AT', new Date().toISOString());
    stage('READY');
  }
  if (batch.status === 'READY') {
    if (!shouldSendEducationReport_(batch.data.result)) stage('SENT');
    else if (options.sendEmail) {
      try {
        sendEducationReport_(batch.data.result, '새 응답·복구 처리', Object.assign({}, options, {
          mailSlot: batch.id
        }));
      } catch (error) {
        if (!options.mailErrors) throw error;
        options.mailErrors.push(error);
        return;
      }
      stage('SENT');
    }
  }
}

function recoverEducationBatches_(options) {
  readEducationBatches_().filter(function (b) {return b.status !== 'SENT';})
    .forEach(function (b) {resumeEducationBatch_(b, options);});
}

function readEducationReviews_() {
  const ss = SpreadsheetApp.openById(EDUCATION_AUTOMATION.masterSpreadsheetId);
  const sheet = ss.getSheetByName('교육 검토 목록');
  return sheet && sheet.getLastRow() > 1
    ? sheet.getRange(2, 1, sheet.getLastRow() - 1, 4).getValues() : [];
}

function updateEducationReviews_(data) {
  const entries = readEducationReviews_();
  const byTime = new Map(entries.map(function (row, i) {return [String(row[0]), i];}));
  const sources = new Map();
  data.rows.forEach(function (source) {
    const key = String(source.timestampMs);
    if (!sources.has(key)) sources.set(key, []);
    sources.get(key).push(source);
  });
  sources.forEach(function (rows, key) {
    const rowNumbers = new Set(rows.map(function (r) {return r.sourceRow;}));
    const issue = data.result.review.find(function (r) {return rowNumbers.has(r.sourceRow);});
    const reason = rows.length > 1 ? '같은 시각의 응답이 여러 개여서 담당자 확인 필요' : issue ? issue.reason : '';
    if (!reason && !byTime.has(key)) return;
    const value = [key, reason ? 'OPEN' : 'RESOLVED', reason, new Date()];
    if (byTime.has(key)) entries[byTime.get(key)] = value;
    else {byTime.set(key, entries.length); entries.push(value);}
  });
  if (!entries.length) return;
  const ss = SpreadsheetApp.openById(EDUCATION_AUTOMATION.masterSpreadsheetId);
  const sheet = getHiddenLogSheet_(ss, '교육 검토 목록', ['응답시각', '상태', '검토사유', '확인시각']);
  ensureEducationRows_(sheet, entries.length + 1);
  sheet.getRange(2, 1, entries.length, 4).setValues(entries);
}

function educationReviewRows_() {
  const data = getEducationSourceSheet_().getDataRange().getValues();
  return readEducationReviews_().filter(function (r) {return r[1] === 'OPEN';}).map(function (entry) {
    const matches = [];
    for (let i = 1; i < data.length; i++) {
      const date = parseEducationDate_(data[i][0]);
      if (date && String(date.getTime()) === String(entry[0])) {
        matches.push({sourceRow: i + 1, timestampMs: date.getTime(), values: data[i]});
      }
    }
    if (matches.length !== 1) throw new Error('검토 응답을 하나로 찾을 수 없습니다. 원본 시각을 확인하세요.');
    return matches[0];
  }).sort(function (a, b) {return a.timestampMs - b.timestampMs;});
}

function previewEducationReviewReprocessing() {
  return withEducationLock_(function () {
    const result = processAttendanceRows_(educationReviewRows_(), {dryRun: true, preserveIdentity: true});
    console.log(JSON.stringify({scanned: result.scanned, added: result.added,
      updated: result.updated, review: result.review.length}));
    return result;
  });
}

function reprocessEducationReviews() {
  return withEducationLock_(function () {
    recoverEducationBatches_({sendEmail: false});
    const rows = educationReviewRows_();
    return rows.length ? queueEducationBatch_(rows, null, {sendEmail: false, preserveIdentity: true}) : createEducationResult_();
  });
}

function getEducationOperationalStatus() {
  const status = {
    lastAppliedAt: PropertiesService.getScriptProperties().getProperty('EDUCATION_LAST_APPLIED_AT'),
    pendingReports: readEducationBatches_().filter(function (b) {return b.status !== 'SENT';}).length,
    unresolvedReviews: readEducationReviews_().filter(function (r) {return r[1] === 'OPEN';}).length
  };
  console.log(JSON.stringify(status));
  return status;
}

function previewEducationOperationalHealth() {
  return withEducationLock_(function () {
    const result = processPendingAttendance_({dryRun: true, sendEmail: false});
    const status = getEducationOperationalStatus();
    const summary = {dryRun: true, scanned: result.scanned, added: result.added,
      updated: result.updated, duplicates: result.duplicates.length,
      review: result.review.length, initializationRequired: Boolean(result.initializationRequired),
      lastAppliedAt: status.lastAppliedAt, pendingReports: status.pendingReports,
      unresolvedReviews: status.unresolvedReviews};
    console.log(JSON.stringify(summary)); return summary;
  });
}

function processAttendanceForLastSunday_(options) {
  if (options.sendEmail) educationContacts_();
  const sourceSheet = getEducationSourceSheet_();
  const data = sourceSheet.getDataRange().getValues();
  const sunday = getMostRecentSunday_(new Date());
  const target = formatEducationDate_(sunday);

  const rows = [];
  for (let index = 1; index < data.length; index++) {
    const timestamp = parseEducationDate_(data[index][0]);
    if (timestamp && formatEducationDate_(timestamp) === target) {
      rows.push({ sourceRow: index + 1, values: data[index] });
    }
  }

  const result = processAttendanceRows_(rows, options);
  result.targetSunday = target;
  if (!options.dryRun) writeEducationLog_('runEducationTest', result);
  if (options.sendEmail) {
    sendEducationReport_(result, '승인된 테스트 실행', options);
  }
  return result;
}

function processAttendanceRows_(sourceRows, options) {
  const result = createEducationResult_();
  result.scanned = sourceRows.length;

  const masterSheet = getEducationMasterSheet_();
  const masterLastRow = masterSheet.getLastRow();
  const width = Math.max(masterSheet.getLastColumn(), 13);
  const masterRows = masterLastRow > 1
    ? masterSheet.getRange(2, 1, masterLastRow - 1, width).getValues()
    : [];

  const phoneIndex = new Map();
  const nameIndex = new Map();
  const currentOrg = typeof readOrgConfiguration_ === 'function' ? readOrgConfiguration_() : null;
  const affiliationHistory = currentOrg ? readEducationAffiliationHistory_() : new Map();
  const affiliationChanges = [];
  let previousByPhone;
  let maxNo = 0;

  masterRows.forEach(function (row, index) {
    const no = Number(row[0]);
    if (Number.isFinite(no)) maxNo = Math.max(maxNo, no);
    addIndexValue_(phoneIndex, normalizeEducationPhone_(row[6]), index);
    addIndexValue_(nameIndex, normalizeEducationName_(row[4]), index);
  });

  sourceRows.forEach(function (source) {
    const row = source.values;
    if (!row || !row[0]) return;

    const timestamp = parseEducationDate_(row[0]);
    const week = parseInt(String(row[2] || '').replace(/[^0-9]/g, ''), 10);
    const name = String(row[4] || '').trim();
    const phoneDisplay = formatEducationPhone_(row[5]);
    const phoneKey = normalizeEducationPhone_(row[5]);
    const gender = transformEducationGender_(row[6]);
    const historicalOrg = currentOrg && timestamp ? readOrgConfiguration_(timestamp) : null;
    const pair = educationAffiliationPair_(row[8], row[9], historicalOrg);
    const group = pair.group;
    const team = pair.team;

    const issueBase = {
      sourceRow: source.sourceRow,
      name: name,
      phone: maskEducationPhone_(phoneDisplay),
      week: week || ''
    };

    if (!timestamp || !name || !phoneKey) {
      result.review.push(Object.assign({}, issueBase, {
        reason: '필수값(타임스탬프/이름/전화번호) 누락'
      }));
      return;
    }
    if (![1, 2, 3, 4].includes(week)) {
      result.review.push(Object.assign({}, issueBase, {
        reason: '허용되지 않은 주차: ' + week
      }));
      return;
    }

    const phoneMatches = phoneIndex.get(phoneKey) || [];
    if (phoneMatches.length > 1) {
      result.review.push(Object.assign({}, issueBase, {
        reason: '교육 시트에 같은 전화번호가 여러 행 존재'
      }));
      return;
    }

    let masterIndex = phoneMatches.length === 1 ? phoneMatches[0] : -1;
    const nameKey = normalizeEducationName_(name);
    if (currentOrg && masterIndex >= 0 &&
        normalizeEducationName_(masterRows[masterIndex][4]) !== nameKey) {
      result.review.push(Object.assign({}, issueBase, { reason: '전화번호는 같지만 교육 명단의 이름이 다름' }));
      return;
    }

    const targetColumnIndex = 7 + (week - 1);
    const needsPriorWeeks = masterIndex < 0 || masterRows[masterIndex].slice(7, targetColumnIndex).some(function (value) {
      return !String(value || '').trim();
    });
    let previous = null;
    if (currentOrg && week > 1 && needsPriorWeeks) {
      if (!previousByPhone) previousByPhone = readPreviousEducationRows_();
      const candidates = previousByPhone.get(phoneKey) || [];
      if (candidates.length > 1 || (candidates.length === 1 &&
          normalizeEducationName_(candidates[0][4]) !== nameKey)) {
        result.review.push(Object.assign({}, issueBase, { reason: '이전 회기의 이름·전화번호 후보가 모호함' }));
        return;
      }
      if (candidates.length === 1) {
        const candidate = candidates[0];
        const unfinished = !String(candidate[10] || '').trim();
        const dates = candidate.slice(7, 10).map(function (value) {
          const date = verifiedEducationDate_(value);
          return date && date.getTime() <= timestamp.getTime() ? value : '';
        });
        const latestWeek = dates.map(Boolean).lastIndexOf(true) + 1;
        if (unfinished && latestWeek && (masterIndex >= 0 || latestWeek === week - 1)) {
          previous = { row: candidate, dates: dates };
        } else if (masterIndex < 0) {
          result.review.push(Object.assign({}, issueBase, { reason: '이전 회기의 주차를 이어 갈 수 있는지 확인 필요' }));
          return;
        }
      }
    }

    if (masterIndex < 0 && week > 1 && !previous) {
      const nameMatches = nameIndex.get(normalizeEducationName_(name)) || [];
      result.review.push(Object.assign({}, issueBase, {
        reason: nameMatches.length === 1
          ? '이름은 일치하지만 전화번호가 달라 자동 반영하지 않음'
          : '이전 주차 교육 대상자를 전화번호로 찾지 못함'
      }));
      return;
    }

    const sessionSunday = getMostRecentSunday_(timestamp);
    const attendanceDate = formatEducationDate_(sessionSunday);
    if (currentOrg && !pair.confirmed) {
      result.review.push(Object.assign({}, issueBase, {
        reason: '응답을 제출한 시점의 군·팀 조합 확인 필요',
        attendancePreserved: true
      }));
    }
    if (currentOrg && masterIndex >= 0 &&
        String(masterRows[masterIndex][targetColumnIndex] || '').trim()) {
      result.duplicates.push(Object.assign({}, issueBase, {
        existing: formatEducationCell_(masterRows[masterIndex][targetColumnIndex])
      }));
      return;
    }
    if (masterIndex < 0) {
      if (!previous && timestamp.getDay() !== 0) {
        result.review.push(Object.assign({}, issueBase, {
          reason: '늦은 1주차 제출은 예배 구분을 알 수 없어 자동 추가하지 않음'
        }));
        return;
      }

      maxNo += 1;
      const teamService = historicalOrg ? findOrgTeamService_(historicalOrg, group, team) : '';
      const service = previous ? previous.row[1] : teamService || getEducationServiceFromTimestamp_(timestamp);
      const newRow = new Array(width).fill('');
      newRow[0] = maxNo;
      newRow[1] = service;
      newRow[2] = previous ? previous.row[2] : '';
      newRow[3] = previous ? previous.row[3] : '';
      newRow[4] = name;
      newRow[5] = gender || (previous ? previous.row[5] : '');
      newRow[6] = phoneDisplay;
      if (previous) {
        for (let column = 7; column < targetColumnIndex; column++) newRow[column] = previous.dates[column - 7];
      }
      if (currentOrg && previous) {
        updateEducationAffiliation_(newRow, pair, timestamp, issueBase, result,
          affiliationHistory, affiliationChanges, options);
      } else if (!currentOrg || pair.confirmed) {
        newRow[2] = group;
        newRow[3] = team;
      }
      newRow[targetColumnIndex] = attendanceDate;
      masterRows.push(newRow);
      masterIndex = masterRows.length - 1;
      addIndexValue_(phoneIndex, phoneKey, masterIndex);
      addIndexValue_(nameIndex, normalizeEducationName_(name), masterIndex);
      result.added += 1;
      result.addedDetails.push({
        sourceRow: source.sourceRow,
        name: name,
        phone: issueBase.phone,
        week: week,
        service: service,
        group: newRow[2] || '(미확인)',
        team: newRow[3] || '(미확인)',
        attendanceDate: attendanceDate
      });
    } else {
      const target = masterRows[masterIndex];

      if (currentOrg) {
        if (previous) {
          for (let column = 7; column < targetColumnIndex; column++) {
            if (!String(target[column] || '').trim()) target[column] = previous.dates[column - 7];
          }
        }
        updateEducationAffiliation_(target, pair, timestamp, issueBase, result,
          affiliationHistory, affiliationChanges, options);
      } else if (!options.preserveIdentity) {
        setEducationAffiliation_(target, pair, issueBase, result);
      }

      if (String(target[targetColumnIndex] || '').trim() !== '') {
        result.duplicates.push(Object.assign({}, issueBase, {
          existing: formatEducationCell_(target[targetColumnIndex])
        }));
        return;
      }
      target[targetColumnIndex] = attendanceDate;
      result.updated += 1;
      result.updatedDetails.push({
        sourceRow: source.sourceRow,
        name: name,
        phone: issueBase.phone,
        week: week,
        attendanceDate: attendanceDate
      });
    }
  });

  if (!options.dryRun && (result.added > 0 || result.updated > 0 || result.infoChanges.length > 0)) {
    writeEducationAffiliationHistory_(affiliationChanges);
    sortEducationMasterRows_(masterRows);
    ensureEducationRows_(masterSheet, masterRows.length + 1);
    if (masterRows.length > 0) {
      masterSheet.getRange(2, 1, masterRows.length, width).setValues(masterRows);
    }
  }

  result.dryRun = Boolean(options.dryRun);
  return result;
}

function educationAffiliationPair_(rawGroup, rawTeam, configuration) {
  if (!configuration) {
    const group = transformEducationGroup_(rawGroup);
    const team = transformEducationTeam_(rawTeam);
    return {
      group: isValidEducationGroup_(group) ? group : '',
      team: isValidEducationTeam_(team) ? team : '',
      confirmed: isValidEducationGroup_(group) && isValidEducationTeam_(team)
    };
  }
  const group = findOrgGroup_(configuration, rawGroup);
  const supplied = String(rawTeam || '').trim().normalize('NFC');
  const team = group && group.teams.find(function (name) {
    return name === supplied || name + '(' + group.label + ')' === supplied;
  });
  const confirmed = Boolean(team);
  return { group: confirmed ? group.key : '', team: confirmed ? team : '', confirmed: confirmed };
}

function verifiedEducationDate_(value) {
  if (Object.prototype.toString.call(value) === '[object Date]') {
    return isNaN(value.getTime()) ? null : value;
  }
  const text = String(value || '').trim();
  const match = text.match(/^(\d{4})\s*[-./]\s*(\d{1,2})\s*[-./]\s*(\d{1,2})\s*\.?$/);
  if (!match) return /^\d{4}-\d{2}-\d{2}T/.test(text) ? parseEducationDate_(text) : null;
  const year = Number(match[1]);
  const month = Number(match[2]) - 1;
  const day = Number(match[3]);
  const date = new Date(year, month, day);
  return date.getFullYear() === year && date.getMonth() === month && date.getDate() === day ? date : null;
}

function readPreviousEducationRows_() {
  const priorId = PropertiesService.getScriptProperties().getProperty('ORG_PREVIOUS_EDUCATION_SPREADSHEET_ID');
  const byPhone = new Map();
  if (!priorId || priorId === EDUCATION_AUTOMATION.masterSpreadsheetId) return byPhone;
  const prior = SpreadsheetApp.openById(priorId).getSheetByName(EDUCATION_AUTOMATION.masterSheetName);
  if (!prior) throw new Error('이전 회기의 교육 출석 현황 시트를 찾을 수 없습니다.');
  if (prior.getLastRow() < 2) return byPhone;
  prior.getRange(2, 1, prior.getLastRow() - 1, 11).getValues().forEach(function (row) {
    addIndexValue_(byPhone, normalizeEducationPhone_(row[6]), row);
  });
  return byPhone;
}

function educationAffiliationKey_(row) {
  return JSON.stringify([normalizeEducationName_(row[4]), normalizeEducationPhone_(row[6])]);
}

function readEducationAffiliationHistory_() {
  const book = SpreadsheetApp.openById(EDUCATION_AUTOMATION.masterSpreadsheetId);
  const sheet = book.getSheetByName('교육 소속 변경 이력');
  const latest = new Map();
  if (!sheet || sheet.getLastRow() < 2) return latest;
  sheet.getRange(2, 1, sheet.getLastRow() - 1, 3).getValues().forEach(function (row) {
    const at = Number(row[1]);
    const saved = latest.get(row[0]);
    if (!saved || at >= saved.at) latest.set(row[0], { at: at, sourceRow: Number(row[2]) });
  });
  return latest;
}

function setEducationAffiliation_(target, pair, issue, result) {
  [[2, '군', pair.group], [3, '팀', pair.team]].forEach(function (fields) {
    const column = fields[0];
    if (!fields[2] || target[column] === fields[2]) return;
    result.infoChanges.push(Object.assign({}, issue, {
      field: fields[1], before: String(target[column] || '(빈값)'), after: fields[2]
    }));
    target[column] = fields[2];
  });
}

function updateEducationAffiliation_(target, pair, timestamp, issue, result, latest, changes, options) {
  if (options.preserveIdentity || !pair.confirmed) return;
  const key = educationAffiliationKey_(target);
  const seen = latest.get(key);
  const at = timestamp.getTime();
  const newerAttendance = target.slice(7, 11).some(function (value) {
    const date = verifiedEducationDate_(value);
    return date && date.getTime() > at;
  });
  if ((seen && at < seen.at) || newerAttendance) return;
  if (seen && at === seen.at && issue.sourceRow !== seen.sourceRow) {
    result.review.push(Object.assign({}, issue, {
      reason: '같은 시각의 응답이 둘 이상 있어 군·팀 확인 필요',
      attendancePreserved: true
    }));
    return;
  }
  const oldGroup = String(target[2] || '');
  const oldTeam = String(target[3] || '');
  if (oldGroup === pair.group && oldTeam === pair.team) return;
  setEducationAffiliation_(target, pair, issue, result);
  // 시트 반영이 중간에 실패하면 같은 응답 시각의 기록을 재사용합니다.
  if (!seen || at !== seen.at) {
    changes.push([key, at, issue.sourceRow, oldGroup, oldTeam, pair.group, pair.team]);
  }
  latest.set(key, { at: at, sourceRow: issue.sourceRow });
}

function writeEducationAffiliationHistory_(changes) {
  if (!changes.length) return;
  const book = SpreadsheetApp.openById(EDUCATION_AUTOMATION.masterSpreadsheetId);
  const sheet = getHiddenLogSheet_(book, '교육 소속 변경 이력',
    ['교육 대상 식별값', '응답 시각(ms)', '응답 행', '이전 군', '이전 팀', '새 군', '새 팀']);
  const start = sheet.getLastRow() + 1;
  ensureEducationRows_(sheet, start + changes.length - 1);
  sheet.getRange(start, 1, changes.length, 7).setValues(changes.map(function (row) {
    return row.map(function (value) {
      return typeof value === 'string' && /^[=+@]/.test(value) ? "'" + value : value;
    });
  }));
}

function createEducationResult_() {
  return {
    scanned: 0,
    added: 0,
    updated: 0,
    addedDetails: [],
    updatedDetails: [],
    duplicates: [],
    infoChanges: [],
    review: [],
    dryRun: false
  };
}

// 정기 반영 결과 메일은 사람이 확인할 일(수동 확인 필요)이 있을 때만 보낸다(REQ-MAIL-002).
// 신규·출석·중복·군팀 변경만 있는 정상 결과는 보내지 않는다. 테스트 실행은 이 조건을 거치지 않는다.
function shouldSendEducationReport_(result) {
  return result.review.length > 0;
}

function sendEducationReport_(result, label, options) {
  const settings = options.mailSettings === undefined ? educationMailSnapshot_(options.forceTestRecipient) : options.mailSettings;
  const recipients = options.mailRecipients ||
    educationMailRecipients_('EDUCATION_UPDATE', options.forceTestRecipient, settings);
  const message = createEducationReportMessage_(result, label, Object.assign({}, options, { mailRecipients: recipients }));
  if (settings && options.mailSlot) {
    message.delivery = mailRoutingDelivery_(settings, 'EDUCATION_UPDATE', '', options.mailSlot);
    // 처리 기록에 대기로 남은 보고는 다시 보낸다(REQ-EDU-004). 끊긴 발송 표시가 재시도를 막지 않게 지운다.
    const properties = PropertiesService.getScriptProperties();
    const key = 'MAIL_DELIVERY_' + message.delivery.key;
    if (String(properties.getProperty(key) || '').startsWith('SENDING:')) properties.deleteProperty(key);
  }
  sendEducationEmail_(message);
}

function createEducationReportMessage_(result, label, options) {
  const forceTestRecipient = Boolean(options && options.forceTestRecipient);
  const subject = '[새가족교육 자동화] ' + label + ' | 신규 ' +
    result.added + '명 · 출석 ' + result.updated + '건 · 중복 ' +
    result.duplicates.length + '건 · 검토 ' + result.review.length + '건';
  const modeText = result.dryRun
    ? '미리보기(시트 변경 없음)'
    : '실제 반영';

  let body = '';
  body += '[이 메일이 정리하는 내용]\n';
  body += '새가족교육 출석 웹페이지의 새 응답을 교육 출석 현황 시트에 반영한 결과입니다.\n';
  body += '- 1주차 신규 응답: 교육 대상자 행을 새로 만듭니다.\n';
  body += '- 2~4주차 응답: 해당 주차 출석일을 기록합니다.\n';
  body += '- 이미 출석일이 있는 응답: 중복으로 분류하며 덮어쓰지 않습니다.\n';
  body += '- 군·팀이 달라진 응답: 제출 당시 확인된 최신 소속을 반영합니다.\n\n';

  body += '[실행 요약]\n';
  body += '실행 구분: ' + label + '\n';
  body += '반영 방식: ' + modeText + '\n';
  body += '확인한 새 응답: ' + result.scanned + '건\n';
  body += '신규 대상자 추가: ' + result.added + '명\n';
  body += '기존 대상자 출석 반영: ' + result.updated + '건\n';
  body += '이미 기록된 중복: ' + result.duplicates.length + '건\n';
  body += '군·팀 최신화: ' + result.infoChanges.length + '건\n';
  body += '수동 확인 필요: ' + result.review.length + '건\n\n';

  body = buildEducationTextBody_(body, result);

  let html = '<div style="max-width:980px;margin:0 auto;' +
    'font-family:Malgun Gothic,Arial,sans-serif;color:#1f2937">';
  html += '<h2 style="margin-bottom:8px">새가족교육 출석 자동화 상세 결과</h2>';
  html += '<p style="margin-top:0;color:#6b7280">' +
    escapeEducationHtml_(label) + ' · ' + escapeEducationHtml_(modeText) +
    '</p>';
  html += '<div style="padding:14px 16px;background:#eff6ff;' +
    'border-left:4px solid #2563eb;margin:16px 0">';
  html += '<b>무엇을 정리했나요?</b><br>';
  html += '출석 웹페이지의 새 응답을 교육 출석 현황 시트에 연결했습니다. ' +
    '1주차는 대상자를 추가하고, 2~4주차는 해당 주차 출석일을 기록합니다. ' +
    '이미 기록된 응답은 덮어쓰지 않고 중복으로 분류하며, 군·팀은 제출 당시 확인된 최신 소속을 반영합니다.';
  html += '</div>';
  html += createEducationSummaryTable_([
    ['확인 응답', result.scanned + '건'],
    ['신규 추가', result.added + '명'],
    ['출석 반영', result.updated + '건'],
    ['중복', result.duplicates.length + '건'],
    ['군·팀 변경', result.infoChanges.length + '건'],
    ['검토 필요', result.review.length + '건']
  ]);
  html += createEducationDetailHtml_(result);
  html += '<p style="margin-top:24px"><a href="https://docs.google.com/spreadsheets/d/' +
    EDUCATION_AUTOMATION.masterSpreadsheetId +
    '/edit#gid=0">교육 출석 현황 시트 열기</a> · ' +
    '<a href="https://docs.google.com/spreadsheets/d/' +
    EDUCATION_AUTOMATION.sourceSpreadsheetId +
    '/edit#gid=679249123">원본 출석 응답 열기</a></p>';
  html += '<p style="color:#6b7280;font-size:12px">' +
    escapeEducationHtml_(describeEducationRecipients_(forceTestRecipient, options && options.mailRecipients)) +
    '</p></div>';

  return {
    subject: subject,
    body: body,
    htmlBody: html,
    forceTestRecipient: forceTestRecipient,
    recipients: options && options.mailRecipients
  };
}

/**
 * 메일 하단에 실제 수신 대상을 그대로 적습니다.
 * 운영 모드에서 '한 명에게만 발송'이라고 잘못 안내하던 문구를 대체합니다.
 */
function describeEducationRecipients_(forceTestRecipient, recipients) {
  const contacts = educationContacts_();
  if (forceTestRecipient || EDUCATION_AUTOMATION.mode !== 'PRODUCTION') {
    return '이 메일은 테스트 발송이라 ' +
      contacts.testRecipient + ' 한 명에게만 전달됩니다.';
  }
  return '이 메일은 운영 수신자 ' + (recipients || contacts.admins).length + '명에게 발송됩니다.';
}

function educationMailSnapshot_(forceTestRecipient) {
  return !forceTestRecipient && EDUCATION_AUTOMATION.mode === 'PRODUCTION' &&
    typeof readMailRoutes_ === 'function' ?
      (typeof readRuntimeMailRoutes_ === 'function' ? readRuntimeMailRoutes_() : readMailRoutes_()) : null;
}

function educationMailRecipients_(route, forceTestRecipient, settings) {
  const contacts = educationContacts_();
  if (forceTestRecipient || EDUCATION_AUTOMATION.mode !== 'PRODUCTION') return [contacts.testRecipient];
  const snapshot = settings === undefined ? educationMailSnapshot_(forceTestRecipient) : settings;
  return snapshot ? resolveMailRecipients_(snapshot, route, '', contacts.admins) : contacts.admins;
}

/**
 * 교육 메일의 운영 수신자·테스트 수신자·문자공지 임원 번호(REQ-ORGSETTINGS-006).
 * 설정 파일의 운영 연락처 탭을 실행마다 한 번 읽고, 없으면 위 설정 객체 값을 쓴다.
 */
function educationContacts_() {
  const defaults = {
    educationAdmins: EDUCATION_AUTOMATION.productionRecipients,
    testRecipient: [EDUCATION_AUTOMATION.testRecipient],
    executivePhones: typeof NOTIFICATION_CONFIG === 'undefined' ? [] : NOTIFICATION_CONFIG.executivePhones
  };
  const details = typeof readOperationalContacts_ === 'function' ? readOperationalContacts_(defaults) : null;
  return {
    admins: (details ? details.educationAdmins.values : defaults.educationAdmins).slice(),
    testRecipient: details ? details.testRecipient.values[0] : EDUCATION_AUTOMATION.testRecipient,
    executivePhones: (details ? details.executivePhones.values : defaults.executivePhones).slice(),
    details: details
  };
}

/** 편집기에서 실행한다. 운영 연락처의 출처와 개수만 실행 로그에 남기고 메일은 보내지 않는다. */
function showEducationContacts() {
  const contacts = educationContacts_();
  const text = contacts.details
    ? describeOperationalContacts_(contacts.details, ['educationAdmins', 'testRecipient', 'executivePhones'])
    : '운영 연락처 읽기 코드가 없어 설정 객체 값을 씁니다.';
  console.log('운영 연락처 확인\n' + text);
  return text;
}

function buildEducationTextBody_(body, result) {
  if (result.addedDetails.length) {
    body += '[신규 대상자 추가 상세]\n';
    result.addedDetails.slice(0, 100).forEach(function (item) {
      body += '- 응답 ' + item.sourceRow + '행 / ' + item.name +
        ' / ' + item.phone + ' / ' + item.week + '주차 / ' +
        item.service + ' / ' + item.group + ' ' + item.team +
        ' / 출석일 ' + item.attendanceDate + '\n';
    });
    body += '\n';
  }
  if (result.updatedDetails.length) {
    body += '[기존 대상자 출석 반영 상세]\n';
    result.updatedDetails.slice(0, 100).forEach(function (item) {
      body += '- 응답 ' + item.sourceRow + '행 / ' + item.name +
        ' / ' + item.phone + ' / ' + item.week +
        '주차 / 출석일 ' + item.attendanceDate + '\n';
    });
    body += '\n';
  }
  if (result.duplicates.length) {
    body += '[이미 기록된 중복 상세 - 시트 변경 없음]\n';
    result.duplicates.slice(0, 100).forEach(function (item) {
      body += '- 응답 ' + item.sourceRow + '행 / ' + item.name +
        ' / ' + item.phone + ' / ' + item.week +
        '주차 / 기존 기록 ' + item.existing + '\n';
    });
    body += '\n';
  }
  if (result.infoChanges.length) {
    body += '[군·팀 최신화 상세]\n';
    result.infoChanges.slice(0, 100).forEach(function (item) {
      body += '- 응답 ' + item.sourceRow + '행 / ' + item.name +
        ' / ' + item.field + ': ' + item.before + ' → ' +
        item.after + ' / ' + item.week + '주차 응답 기준\n';
    });
    body += '\n';
  }
  if (result.review.length) {
    body += '[수동 확인 필요 상세]\n';
    result.review.slice(0, 100).forEach(function (item) {
      body += '- 응답 ' + item.sourceRow + '행 / ' +
        (item.name || '이름 없음') + ' / ' + item.phone +
        ' / ' + item.week + '주차 / ' + item.reason + '\n';
    });
  }
  return body;
}

function createEducationDetailHtml_(result) {
  let html = '';
  if (result.addedDetails.length) {
    html += '<h3>1. 신규 대상자 추가</h3>' +
      '<table style="width:100%;border-collapse:collapse;font-size:13px">' +
      '<tr style="background:#ecfdf5"><th>응답 행</th><th>이름</th>' +
      '<th>전화번호</th><th>주차</th><th>예배</th><th>군·팀</th><th>출석일</th></tr>';
    result.addedDetails.slice(0, 100).forEach(function (item) {
      html += '<tr>' + createEducationTableCell_(item.sourceRow) +
        createEducationTableCell_(item.name) +
        createEducationTableCell_(item.phone) +
        createEducationTableCell_(item.week + '주차') +
        createEducationTableCell_(item.service) +
        createEducationTableCell_(item.group + ' ' + item.team) +
        createEducationTableCell_(item.attendanceDate) + '</tr>';
    });
    html += '</table>';
  }
  if (result.updatedDetails.length) {
    html += '<h3>2. 기존 대상자 출석 반영</h3>' +
      '<table style="width:100%;border-collapse:collapse;font-size:13px">' +
      '<tr style="background:#eff6ff"><th>응답 행</th><th>이름</th>' +
      '<th>전화번호</th><th>주차</th><th>출석일</th></tr>';
    result.updatedDetails.slice(0, 100).forEach(function (item) {
      html += '<tr>' + createEducationTableCell_(item.sourceRow) +
        createEducationTableCell_(item.name) +
        createEducationTableCell_(item.phone) +
        createEducationTableCell_(item.week + '주차') +
        createEducationTableCell_(item.attendanceDate) + '</tr>';
    });
    html += '</table>';
  }
  if (result.duplicates.length) {
    html += '<h3>3. 이미 기록된 중복 <span style="font-size:12px;color:#6b7280">(변경 없음)</span></h3>' +
      '<table style="width:100%;border-collapse:collapse;font-size:13px">' +
      '<tr style="background:#f9fafb"><th>응답 행</th><th>이름</th>' +
      '<th>전화번호</th><th>주차</th><th>기존 기록</th></tr>';
    result.duplicates.slice(0, 100).forEach(function (item) {
      html += '<tr>' + createEducationTableCell_(item.sourceRow) +
        createEducationTableCell_(item.name) +
        createEducationTableCell_(item.phone) +
        createEducationTableCell_(item.week + '주차') +
        createEducationTableCell_(item.existing) + '</tr>';
    });
    html += '</table>';
  }
  if (result.infoChanges.length) {
    html += '<h3>4. 군·팀 최신화</h3>' +
      '<table style="width:100%;border-collapse:collapse;font-size:13px">' +
      '<tr style="background:#fefce8"><th>응답 행</th><th>이름</th>' +
      '<th>항목</th><th>기존 값</th><th>최신 값</th><th>근거</th></tr>';
    result.infoChanges.slice(0, 100).forEach(function (item) {
      html += '<tr>' + createEducationTableCell_(item.sourceRow) +
        createEducationTableCell_(item.name) +
        createEducationTableCell_(item.field) +
        createEducationTableCell_(item.before) +
        createEducationTableCell_(item.after) +
        createEducationTableCell_(item.week + '주차 응답') + '</tr>';
    });
    html += '</table>';
  }
  if (result.review.length) {
    html += '<h3>5. 수동 확인 필요</h3>' +
      '<table style="width:100%;border-collapse:collapse;font-size:13px">' +
      '<tr style="background:#fff7ed"><th>응답 행</th><th>이름</th>' +
      '<th>전화번호</th><th>주차</th><th>사유</th></tr>';
    result.review.slice(0, 100).forEach(function (item) {
      html += '<tr>' + createEducationTableCell_(item.sourceRow) +
        createEducationTableCell_(item.name || '이름 없음') +
        createEducationTableCell_(item.phone) +
        createEducationTableCell_(item.week + '주차') +
        createEducationTableCell_(item.reason) + '</tr>';
    });
    html += '</table>';
  }
  return html;
}

function createEducationSummaryTable_(items) {
  let html = '<table style="width:100%;border-collapse:collapse;margin:8px 0 18px"><tr>';
  items.forEach(function (item) {
    html += '<td style="padding:12px 8px;border:1px solid #dbeafe;' +
      'background:#f8fafc;text-align:center"><div style="font-size:12px;' +
      'color:#64748b">' + escapeEducationHtml_(item[0]) +
      '</div><b style="font-size:17px">' +
      escapeEducationHtml_(item[1]) + '</b></td>';
  });
  return html + '</tr></table>';
}

function createEducationTableCell_(value) {
  return '<td style="padding:8px;border:1px solid #e5e7eb">' +
    escapeEducationHtml_(value) + '</td>';
}

function sendEducationEmail_(message) {
  // run*Test 계열은 현재 모드와 무관하게 테스트 수신자 한 명으로 고정합니다.
  const contacts = educationContacts_();
  const testOnly = Boolean(message.forceTestRecipient) ||
    EDUCATION_AUTOMATION.mode !== 'PRODUCTION';
  const recipients = testOnly
    ? [contacts.testRecipient]
    : (message.recipients || contacts.admins);

  const uniqueRecipients = Array.from(new Set(recipients.map(String).map(function (v) {
    return v.trim();
  }).filter(Boolean)));

  if (!testOnly && !uniqueRecipients.length) return;
  if (testOnly) {
    if (uniqueRecipients.length !== 1 ||
        uniqueRecipients[0].toLowerCase() !== String(contacts.testRecipient || '').trim().toLowerCase()) {
      throw new Error('테스트 메일 수신자 안전장치 위반');
    }
  }

  try {
    const data = {
      to: uniqueRecipients.join(','),
      subject: (testOnly ? '[TEST] ' : '') + message.subject,
      body: message.body || 'HTML 메일입니다.',
      htmlBody: message.htmlBody || undefined
    };
    if (!testOnly && message.delivery) mailRoutingSendOnce_(message.delivery, function () { MailApp.sendEmail(data); });
    else MailApp.sendEmail(data);
  } catch (error) {
    // 메일 서비스 오류 문구에 주소가 들어갈 수 있어 지우고 다시 알린다(REQ-ORGSETTINGS-006).
    const detail = String(error && error.message || error);
    throw new Error('메일 발송에 실패했습니다(수신자 ' + uniqueRecipients.length + '명)' +
      (detail.indexOf('@') === -1 ? ': ' + detail : '. 서비스 오류 문구에 주소가 있어 생략했습니다.'));
  }
}

/**
 * 실행 결과를 숨김 로그 시트에 최신순으로 남깁니다.
 * 운영 화면에는 보이지 않도록 항상 숨김 상태를 유지합니다.
 */
function writeEducationLog_(functionName, result) {
  const ss = SpreadsheetApp.openById(EDUCATION_AUTOMATION.masterSpreadsheetId);
  const sheet = getHiddenEducationLogSheet_(ss, [
    '실행시각', '함수', '모드', '확인', '추가', '갱신',
    '중복', '정보변경', '검토필요'
  ]);

  if (sheet.getLastRow() > 1) sheet.insertRowAfter(1);
  sheet.getRange(2, 1, 1, 9).setValues([[
    new Date(), functionName, EDUCATION_AUTOMATION.mode,
    result.scanned, result.added, result.updated,
    result.duplicates.length, result.infoChanges.length, result.review.length
  ]]);
  sheet.getRange(2, 1).setNumberFormat('yyyy. MM. dd HH:mm:ss');
  return { logged: true };
}

function getHiddenEducationLogSheet_(spreadsheet, headers) {
  return getHiddenLogSheet_(
    spreadsheet, EDUCATION_AUTOMATION.logSheetName, headers
  );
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

function withEducationLock_(callback) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) throw new Error('다른 교육 자동화가 실행 중입니다.');
  try {
    return callback();
  } finally {
    lock.releaseLock();
  }
}

function getEducationMasterSheet_() {
  const sheet = SpreadsheetApp
    .openById(EDUCATION_AUTOMATION.masterSpreadsheetId)
    .getSheetByName(EDUCATION_AUTOMATION.masterSheetName);
  if (!sheet) throw new Error('교육 출석 현황 시트를 찾을 수 없습니다.');
  return sheet;
}

function getEducationSourceSheet_() {
  const sheet = SpreadsheetApp
    .openById(EDUCATION_AUTOMATION.sourceSpreadsheetId)
    .getSheetByName(EDUCATION_AUTOMATION.sourceSheetName);
  if (!sheet) throw new Error('설문지 응답 시트를 찾을 수 없습니다.');
  return sheet;
}

function getEducationCursorTime_(sourceSheet, properties) {
  const storedValue = properties.getProperty(
    EDUCATION_AUTOMATION.cursorProperty
  );
  if (storedValue !== null) {
    const storedTime = Number(storedValue);
    if (Number.isFinite(storedTime) && storedTime >= 0) return storedTime;
  }

  const legacyRow = Number(
    properties.getProperty(EDUCATION_AUTOMATION.legacyCursorProperty)
  );
  if (!Number.isFinite(legacyRow) || legacyRow < 2 ||
      legacyRow > sourceSheet.getLastRow()) {
    return null;
  }

  const legacyTimestamp = parseEducationDate_(
    sourceSheet.getRange(legacyRow, 1).getValue()
  );
  return legacyTimestamp ? legacyTimestamp.getTime() : null;
}

function getLatestEducationTimestamp_(sourceSheet) {
  const lastRow = sourceSheet.getLastRow();
  if (lastRow <= 1) return 0;

  return sourceSheet.getRange(2, 1, lastRow - 1, 1)
    .getValues()
    .reduce(function (latest, row) {
      const timestamp = parseEducationDate_(row[0]);
      return timestamp ? Math.max(latest, timestamp.getTime()) : latest;
    }, 0);
}

function sortEducationMasterRows_(rows) {
  rows.sort(function (a, b) {
    return getEducationLatestActivityTime_(b) -
      getEducationLatestActivityTime_(a) ||
      Number(b[0] || 0) - Number(a[0] || 0);
  });
  return rows;
}

function getEducationLatestActivityTime_(row) {
  let latest = 0;
  for (let column = 7; column <= 10; column++) {
    const date = parseEducationDate_(row[column]);
    if (date) latest = Math.max(latest, date.getTime());
  }
  return latest;
}

/**
 * 교육 현황과 자동화 로그의 기존 데이터도 최신순으로 정렬합니다.
 */
function sortEducationManagementNewestFirst() {
  const masterSheet = getEducationMasterSheet_();
  const lastRow = masterSheet.getLastRow();
  const width = Math.max(masterSheet.getLastColumn(), 13);

  if (lastRow > 2) {
    const rows = masterSheet.getRange(2, 1, lastRow - 1, width).getValues();
    sortEducationMasterRows_(rows);
    masterSheet.getRange(2, 1, rows.length, width).setValues(rows);
  }

  const ss = SpreadsheetApp.openById(EDUCATION_AUTOMATION.masterSpreadsheetId);
  const logSheet = ss.getSheetByName(EDUCATION_AUTOMATION.logSheetName);
  if (logSheet && logSheet.getLastRow() > 2) {
    logSheet.getRange(
      2, 1, logSheet.getLastRow() - 1, logSheet.getLastColumn()
    ).sort({ column: 1, ascending: false });
  }
  SpreadsheetApp.flush();
  return Math.max(lastRow - 1, 0);
}

function ensureEducationRows_(sheet, requiredRows) {
  const missing = requiredRows - sheet.getMaxRows();
  if (missing > 0) sheet.insertRowsAfter(sheet.getMaxRows(), missing);
}

function addIndexValue_(map, key, value) {
  if (!key) return;
  if (!map.has(key)) map.set(key, []);
  map.get(key).push(value);
}

function normalizeEducationPhone_(value) {
  return String(value || '').replace(/[^0-9]/g, '');
}

function formatEducationPhone_(value) {
  const phone = normalizeEducationPhone_(value);
  if (phone.length === 11) {
    return phone.replace(/(\d{3})(\d{4})(\d{4})/, '$1-$2-$3');
  }
  if (phone.length === 10) {
    return phone.replace(/(\d{3})(\d{3})(\d{4})/, '$1-$2-$3');
  }
  return String(value || '').trim();
}

function maskEducationPhone_(value) {
  const phone = normalizeEducationPhone_(value);
  if (phone.length < 7) return '번호확인필요';
  return phone.slice(0, 3) + '-****-' + phone.slice(-4);
}

function normalizeEducationName_(value) {
  return String(value || '').trim().normalize('NFC').replace(/\s+/g, '');
}

function transformEducationGender_(value) {
  const text = String(value || '');
  if (text.includes('남')) return '남';
  if (text.includes('여')) return '여';
  return '';
}

function transformEducationGroup_(value) {
  const text = String(value || '').trim();
  if (!text || text.includes('모르겠')) return '';
  return text.charAt(0);
}

function transformEducationTeam_(value) {
  const text = String(value || '').trim();
  if (!text || text.includes('모르겠')) return '';
  return text.split('(')[0].trim();
}

function isValidEducationGroup_(value) {
  return ['석', '총', '신', '슬', '명', '전', '조', '영', '임'].includes(value);
}

function isValidEducationTeam_(value) {
  return Boolean(value && value !== '미정');
}

function getEducationServiceFromTimestamp_(date) {
  const minutes = date.getHours() * 60 + date.getMinutes();
  return minutes < EDUCATION_AUTOMATION.serviceCutoffMinutes ? 4 : 5;
}

function getMostRecentSunday_(dateValue) {
  const date = new Date(dateValue);
  date.setHours(0, 0, 0, 0);
  date.setDate(date.getDate() - date.getDay());
  return date;
}

function parseEducationDate_(value) {
  if (value instanceof Date && !isNaN(value.getTime())) return value;
  const date = new Date(value);
  return isNaN(date.getTime()) ? null : date;
}

function formatEducationDate_(value) {
  return Utilities.formatDate(new Date(value), 'Asia/Seoul', 'yyyy-MM-dd');
}

function formatEducationCell_(value) {
  if (value instanceof Date && !isNaN(value.getTime())) {
    return formatEducationDate_(value);
  }
  return String(value || '');
}

function escapeEducationHtml_(value) {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
