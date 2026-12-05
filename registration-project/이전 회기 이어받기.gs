/**
 * 이전 회기(2026) 등록자 이어받기. specs/registration-carry-over.md (REQ-CARRY-001~003)
 * 같은 등록 Apps Script 프로젝트의 설정·전화번호 정규화·군 설정 함수를 함께 쓴다.
 * 2026 파일은 읽기만 한다.
 */
const REGISTRATION_CARRY_OVER = Object.freeze({
  enabled: true,
  spreadsheetId: '1dBO4rhCCadxO-KVBX_Jmg4aDcV9zim_sqM95JKd4Snk',
  registrationSheetName: '등록 새가족',
  completionSheetName: '새가족교육 수료현황',
  year: 2026,
  // 교육 프로젝트 문자공지 명단(NOTIFICATION_CONFIG)과 같은 값이어야 한다. 테스트가 확인한다.
  weeksLimit: 15,
  fixedStartDate: '2025-11-02'
});

function carryOverIsDate_(value) {
  return Object.prototype.toString.call(value) === '[object Date]' && !isNaN(value.getTime());
}

/** 이어받기 기간 시작일. 문자공지 명단(sendNewcomerNotifications_)과 같은 계산이다. */
function carryOverWindowStart_(today) {
  const base = carryOverIsDate_(today) ? new Date(today.getTime()) : new Date();
  base.setHours(0, 0, 0, 0);
  const limit = new Date(base);
  limit.setDate(limit.getDate() - REGISTRATION_CARRY_OVER.weeksLimit * 7);
  const fixed = new Date(REGISTRATION_CARRY_OVER.fixedStartDate);
  fixed.setHours(0, 0, 0, 0);
  return limit < fixed ? fixed : limit;
}

/** 2026 등록일. 연도 없는 'M/d'는 설정한 해로 읽는다. 읽지 못하면 null. */
function parseCarryOverDate_(value) {
  if (carryOverIsDate_(value)) {
    return new Date(value.getFullYear(), value.getMonth(), value.getDate());
  }
  const text = String(value || '').trim();
  if (!text) return null;
  let match = text.match(/^(\d{4})\s*[-./]\s*(\d{1,2})\s*[-./]\s*(\d{1,2})\.?$/);
  let year;
  let month;
  let day;
  if (match) {
    year = Number(match[1]); month = Number(match[2]); day = Number(match[3]);
  } else {
    match = text.match(/^(\d{1,2})\s*[/.]\s*(\d{1,2})\.?$/);
    if (!match) return null;
    year = REGISTRATION_CARRY_OVER.year; month = Number(match[1]); day = Number(match[2]);
  }
  const date = new Date(year, month - 1, day);
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) {
    return null;
  }
  return date;
}

/**
 * 2026 군·팀을 팀 이름으로 현재 편성에 맞춘다. 군 글자로는 정하지 않는다.
 * 설정이 없으면 그대로 두고, 찾지 못하면 '신군(2026)'처럼 표시해 미배정으로 센다.
 */
function mapCarryOverGroup_(rawGroup, rawTeam, configuration) {
  const group = String(rawGroup || '').trim();
  const team = String(rawTeam || '').trim();
  if (!configuration) return { group: group, team: team, mapped: true };
  const teamKey = team.normalize('NFC').replace(/\([^)]*\)$/, '').trim();
  const owners = teamKey ? configuration.groups.filter(function (candidate) {
    return (candidate.teams || []).some(function (name) {
      return String(name).normalize('NFC') === teamKey;
    });
  }) : [];
  if (owners.length === 1) {
    return { group: owners[0].label || owners[0].key, team: teamKey, mapped: true };
  }
  const base = !group || /군$/.test(group) ? group : group + '군';
  const label = base + '(' + REGISTRATION_CARRY_OVER.year + ')';
  return { group: label, team: team, mapped: false };
}

/**
 * 이어받을 2026 등록 줄과 2026 수료현황의 수동 입력을 읽는다.
 * 돌려주는 rows는 '등록 새가족'과 같은 열 배치이고, 등록일(B)·군(D)·팀(E)만 바뀐다.
 * originalGroup/originalTeam은 교육 시트와의 불일치 비교에 쓴다.
 */
function readCarryOverRegistrations_(currentRegistrationRows, configuration, today) {
  const empty = { rows: [], manualByPhone: new Map(), carried: 0, unmapped: 0, undated: 0, skipped: false };
  if (!REGISTRATION_CARRY_OVER.enabled) return Object.assign(empty, { skipped: true });
  const start = carryOverWindowStart_(today);
  if (start > new Date(REGISTRATION_CARRY_OVER.year, 11, 31)) {
    return Object.assign(empty, { skipped: true });
  }

  const ss = SpreadsheetApp.openById(REGISTRATION_CARRY_OVER.spreadsheetId);
  const registrationSheet = ss && ss.getSheetByName(REGISTRATION_CARRY_OVER.registrationSheetName);
  const completionSheet = ss && ss.getSheetByName(REGISTRATION_CARRY_OVER.completionSheetName);
  if (!registrationSheet || !completionSheet) {
    throw new Error(REGISTRATION_CARRY_OVER.year + ' 등록 파일의 등록/수료 탭을 찾을 수 없어 이어받기를 멈췄습니다.');
  }

  const sourceRows = registrationSheet.getLastRow() > 1
    ? registrationSheet.getRange(2, 1, registrationSheet.getLastRow() - 1,
      Math.max(registrationSheet.getLastColumn(), 11)).getValues()
    : [];
  const completionRows = completionSheet.getLastRow() > 1
    ? completionSheet.getRange(2, 1, completionSheet.getLastRow() - 1, 15).getValues()
    : [];

  const currentPhones = new Set();
  (currentRegistrationRows || []).forEach(function (row) {
    const phone = normalizeRegistrationPhone_(row[9]);
    if (phone) currentPhones.add(phone);
  });

  const result = Object.assign({}, empty, { manualByPhone: new Map() });
  sourceRows.forEach(function (row, index) {
    const name = String(row[5] || '').trim();
    const phone = normalizeRegistrationPhone_(row[9]);
    if (!name && !phone) return;
    if (phone && currentPhones.has(phone)) return;
    const date = parseCarryOverDate_(row[1]);
    if (date && date < start) return;

    const mapped = mapCarryOverGroup_(row[3], row[4], configuration);
    const copy = row.slice();
    if (date) copy[1] = date;
    copy[3] = mapped.group;
    copy[4] = mapped.team;
    result.rows.push({
      row: copy,
      sourceRow: index + 2,
      originalGroup: String(row[3] || '').trim(),
      originalTeam: String(row[4] || '').trim()
    });
    result.carried += 1;
    if (!mapped.mapped) result.unmapped += 1;
    if (!date) result.undated += 1;
  });

  completionRows.forEach(function (row) {
    const phone = normalizeRegistrationPhone_(row[6]);
    if (!phone) return;
    if (!result.manualByPhone.has(phone)) result.manualByPhone.set(phone, []);
    result.manualByPhone.get(phone).push({
      messageOptOut: row[12],
      unidentified: row[13],
      note: row[14]
    });
  });
  return result;
}

/** 관리자 전체 보고에 붙이는 이어받기 요약. 이어받은 줄이 없으면 비운다. */
function createCarryOverReportText_(syncResult) {
  const info = syncResult && syncResult.carryOver;
  if (!info || info.skipped || !info.carried) return '';
  return '\n[' + REGISTRATION_CARRY_OVER.year + ' 등록자 이어받기]\n' +
    '최근 ' + REGISTRATION_CARRY_OVER.weeksLimit + '주 안의 ' + REGISTRATION_CARRY_OVER.year +
    ' 등록자 ' + info.carried + '명을 함께 셌습니다.\n' +
    '2027 군을 찾지 못해 미배정으로 센 인원: ' + info.unmapped + '명\n' +
    '등록일을 읽지 못한 인원: ' + info.undated + '명\n';
}

function createCarryOverReportHtml_(syncResult) {
  const text = createCarryOverReportText_(syncResult);
  if (!text) return '';
  const lines = text.trim().split('\n');
  return '<div style="margin-top:20px;padding:14px;background:#eff6ff;border:1px solid #bfdbfe;border-radius:8px;text-align:center">' +
    '<h3 style="margin:0 0 8px;color:#1e3a8a;text-align:center">' +
    escapeRegistrationHtml_(lines[0].replace(/^\[|\]$/g, '')) + '</h3>' +
    lines.slice(1).map(function (line) {
      return '<p style="margin:0 0 4px;line-height:1.6;text-align:center">' +
        escapeRegistrationHtml_(line) + '</p>';
    }).join('') + '</div>';
}
