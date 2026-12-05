/**
 * 집중교육 출석을 일반 교육 출석 현황에 안전하게 반영합니다.
 * 기존 주차 값은 덮어쓰지 않으며 전화번호가 유일한 경우에만 자동 매칭합니다.
 */
function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('집중교육')
    .addItem('참석 명단 반영', 'applyIntensiveTrainingFromMenu')
    .addToUi();
}

function applyIntensiveTrainingFromMenu() {
  const ui = SpreadsheetApp.getUi();
  try {
    const result = applyIntensiveTrainingNow();
    ui.alert([
      '집중교육 참석 명단 반영을 마쳤습니다.',
      '확인 ' + result.scanned + '명',
      '추가 ' + result.added + '명',
      '갱신 ' + result.updated + '명',
      '검토 필요 ' + result.conflicts.length + '명'
    ].join('\n'));
    return result;
  } catch (error) {
    const message = error && error.message ? error.message : String(error);
    ui.alert('집중교육 참석 명단 반영 실패\n' + message);
    throw error;
  }
}

function previewIntensiveTraining() {
  return syncIntensiveTraining_({ dryRun: true });
}
function syncIntensiveTraining() {
  if (!EDUCATION_AUTOMATION.active) {
    console.log('교육 자동화가 비활성 상태라 집중교육을 반영하지 않았습니다.');
    return;
  }
  return withEducationLock_(function () {
    return syncIntensiveTraining_({ dryRun: false });
  });
}

/**
 * 사용자 승인 후 집중교육 출석을 실제 교육 출석 현황 시트에 반영합니다.
 *
 * 메일은 보내지 않지만 **미리보기가 아니라 실제 시트 변경**입니다. 먼저
 * `previewIntensiveTraining`으로 바뀔 내용을 확인한 뒤 실행하세요(REQ-EDU-003).
 */
function applyIntensiveTrainingNow() {
  return withEducationLock_(function () {
    return syncIntensiveTraining_({ dryRun: false });
  });
}

function isIntensiveAttendanceMarked_(value) {
  const marker = String(value === null || value === undefined ? '' : value)
    .trim()
    .toUpperCase();
  return marker === 'O' || marker === '0';
}

function isLegacyIntensiveDateLabel_(value, id) {
  const idMatch = String(id).match(/^([1-4])-(\d{1,2})$/);
  const labelMatch = String(value).match(
    /^(?:Sun|Mon|Tue|Wed|Thu|Fri|Sat) ([A-Z][a-z]{2}) (\d{1,2}) 2026 \d{2}:\d{2}:\d{2} GMT[+-]\d{4} \([^)]*\)분기 집중교육$/
  );
  if (!idMatch || !labelMatch) return false;
  const months = ['Jan', 'Feb', 'Mar', 'Apr'];
  return labelMatch[1] === months[Number(idMatch[1]) - 1] &&
    Number(labelMatch[2]) === Number(idMatch[2]);
}

// 집중교육 신청자는 지금 편성의 군으로 신청하므로, 기존 2026 군 글자에 더해
// 적용된 군·팀 설정의 군 약칭도 확인된 군으로 받는다. 일반 교육 반영의 판정
// (isValidEducationGroup_)은 제출 시각의 편성을 따로 읽으므로 건드리지 않는다.
// 설정을 읽지 못하면 기존 판정만 쓴다. 설정 오류가 신규 참석자 일괄 반영을 막지 않게 한다.
function isValidIntensiveGroup_(value) {
  if (isValidEducationGroup_(value)) return true;
  let configuration = null;
  try {
    configuration = typeof readOrgConfiguration_ === 'function' ? readOrgConfiguration_() : null;
  } catch (error) {
    configuration = null;
  }
  return Boolean(configuration && configuration.groups.some(function (group) {
    return group.key === value;
  }));
}

function syncIntensiveTraining_(options) {
  const ss = SpreadsheetApp.openById(
    EDUCATION_AUTOMATION.masterSpreadsheetId
  );
  const intensiveSheet = ss.getSheetByName('26년 집중교육');
  const attendanceSheet = getEducationMasterSheet_();
  if (!intensiveSheet) throw new Error('26년 집중교육 시트를 찾을 수 없습니다.');

  const intensiveLastRow = intensiveSheet.getLastRow();
  const attendanceLastRow = attendanceSheet.getLastRow();
  const result = {
    scanned: 0,
    added: 0,
    updated: 0,
    conflicts: [],
    dryRun: Boolean(options.dryRun)
  };

  if (intensiveLastRow <= 1) return result;

  const intensiveData = intensiveSheet
    .getRange(2, 1, intensiveLastRow - 1, Math.max(intensiveSheet.getLastColumn(), 6))
    .getDisplayValues();
  const attendanceWidth = Math.max(attendanceSheet.getLastColumn(), 13);
  const attendanceRows = attendanceLastRow > 1
    ? attendanceSheet
        .getRange(2, 1, attendanceLastRow - 1, attendanceWidth)
        .getValues()
    : [];

  const phoneIndex = new Map();
  let maxNo = 0;
  attendanceRows.forEach(function (row, index) {
    const no = Number(row[0]);
    if (Number.isFinite(no)) maxNo = Math.max(maxNo, no);
    addIndexValue_(phoneIndex, normalizeEducationPhone_(row[6]), index);
  });

  intensiveData.forEach(function (row, index) {
    if (!isIntensiveAttendanceMarked_(row[5])) return;
    result.scanned += 1;

    const id = String(row[0] || '').trim();
    const group = transformEducationGroup_(row[1]);
    const team = String(row[2] || '').trim();
    const name = String(row[3] || '').trim();
    const phone = formatEducationPhone_(row[4]);
    const phoneKey = normalizeEducationPhone_(phone);
    const quarter = id.split('-')[0];
    const completionText = quarter ? quarter + '분기 집중교육' : '집중교육';

    if (!name || !phoneKey) {
      result.conflicts.push({
        row: index + 2,
        name: name,
        reason: '이름 또는 전화번호 누락'
      });
      return;
    }

    const matches = phoneIndex.get(phoneKey) || [];
    if (matches.length > 1) {
      result.conflicts.push({
        row: index + 2,
        name: name,
        reason: '같은 전화번호가 교육 시트에 여러 행 존재'
      });
      return;
    }

    if (matches.length === 0) {
      maxNo += 1;
      const newRow = new Array(attendanceWidth).fill('');
      newRow[0] = maxNo;
      newRow[2] = isValidIntensiveGroup_(group) ? group : '';
      newRow[3] = isValidEducationTeam_(team) ? team : '';
      newRow[4] = name;
      newRow[6] = phone;
      newRow[7] = 'O';
      newRow[8] = 'O';
      newRow[9] = 'O';
      newRow[10] = completionText;
      attendanceRows.push(newRow);
      addIndexValue_(phoneIndex, phoneKey, attendanceRows.length - 1);
      result.added += 1;
      return;
    }

    const target = attendanceRows[matches[0]];
    let changed = false;
    for (let column = 7; column <= 9; column++) {
      if (String(target[column] || '').trim() === '') {
        target[column] = 'O';
        changed = true;
      }
    }

    if (String(target[10] || '').trim() === '' ||
        isLegacyIntensiveDateLabel_(target[10], id)) {
      target[10] = completionText;
      changed = true;
    } else if (String(target[10]).trim() !== completionText) {
      result.conflicts.push({
        row: index + 2,
        name: name,
        reason: '기존 4주차 값을 보존함: ' + String(target[10])
      });
    }

    if (changed) result.updated += 1;
  });

  if (!options.dryRun && (result.added > 0 || result.updated > 0)) {
    sortEducationMasterRows_(attendanceRows);
    ensureEducationRows_(attendanceSheet, attendanceRows.length + 1);
    attendanceSheet
      .getRange(2, 1, attendanceRows.length, attendanceWidth)
      .setValues(attendanceRows);
    writeEducationLog_('syncIntensiveTraining', {
      scanned: result.scanned,
      added: result.added,
      updated: result.updated,
      duplicates: [],
      infoChanges: [],
      review: result.conflicts
    });
  }

  console.log(JSON.stringify(result));
  return result;
}
