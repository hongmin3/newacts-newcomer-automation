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
  fixedStartDate: '2025-11-02',
  // 2027에 이름이 바뀐 팀(2026 이름 → 2027 이름). 2026-12-09 운영자 결정.
  teamRenames: Object.freeze({ '푸릇': '예사', '로뎀': '모어' }),
  // 2027에 같은 팀이 없어 군만 정한 팀(2026 팀 이름 → 2027 군 약칭). 팀 이름은 그대로 둔다(2026-12-09 결정).
  teamGroupOnly: Object.freeze({ '서사': '남' })
});

function carryOverIsDate_(value) {
  return Object.prototype.toString.call(value) === '[object Date]' && !isNaN(value.getTime());
}

/**
 * 이어받기와 교육 출석 맞추기에서 쓰는 전화번호 키. 숫자만 남기고 국가번호·앞자리 0 표기 차이를 없애
 * 같은 번호가 표기만 달라도 같은 번호로 본다. 모든 비교(중복·수동 입력·거부·교육 출석)가 이 함수를 쓴다.
 */
function carryOverPhoneKey_(value) {
  let digits = normalizeRegistrationPhone_(value);
  // 국가번호 표기(+82 10…, +82 (0)10…, 82 010…)는 국내 표기(010…)로 바꾼다.
  if (/^82/.test(digits)) {
    const rest = digits.slice(2).replace(/^0/, '');
    if (rest.length >= 9 && rest.length <= 10) digits = '0' + rest;
  } else if (/^1[016-9]\d{7,8}$/.test(digits)) {
    // 숫자 칸에서 앞의 0이 사라진 표기(1012345678)
    digits = '0' + digits;
  }
  return digits;
}

/** 문자공지 명단(문자 명단 리스트.gs)과 같은 문자 거부 판정이다. */
function isCarryOverOptOut_(value) {
  return String(value || '').trim().toUpperCase() === 'O';
}

function carryOverBlank_(value) {
  return String(value === undefined || value === null ? '' : value).trim() === '';
}

/**
 * 수동 입력(M 문자 거부·N 미확인·O 비고)을 칸마다 따로 합친다. REQ-CARRY-003.
 * current는 2027 수료현황, previous는 2026 수료현황에서 같은 전화번호인 줄들이다.
 * - 문자 거부: 어느 줄이든 'O'면 'O'. 같은 번호가 여러 줄이어도 거부를 지우지 않는다.
 *   'O'가 아닌 값은 2027 값이 먼저, 없으면 2026 값을 쓴다.
 * - 미확인·비고: 칸마다 2027 값이 있으면 그 값, 없으면 2026에서 이름이 같은 줄이 하나일 때 그 값.
 *   같은 번호가 여러 줄이면 사람을 가릴 수 없어 비워 둔다.
 */
function mergeCarryOverManual_(current, previous, nameKey) {
  const cur = current || [];
  const prev = previous || [];
  const all = cur.concat(prev);
  // 미확인·비고는 사람별 값이다. 2026 값은 이름이 같은 줄만 쓴다(번호를 같이 쓰는 가족에게 복사하지 않는다).
  const prevPerson = nameKey ? prev.filter(function (item) { return item.nameKey === nameKey; }) : prev;
  let messageOptOut = '';
  const flagged = all.filter(function (item) { return isCarryOverOptOut_(item.messageOptOut); })[0];
  const other = all.filter(function (item) { return !carryOverBlank_(item.messageOptOut); })[0];
  messageOptOut = flagged ? flagged.messageOptOut : (other ? other.messageOptOut : '');
  function pick(field) {
    const filled = cur.filter(function (item) { return !carryOverBlank_(item[field]); });
    if (cur.length === 1 && filled.length) return cur[0][field];
    if (cur.length > 1 && filled.length) return '';
    return prevPerson.length === 1 ? prevPerson[0][field] : '';
  }
  return { messageOptOut: messageOptOut, unidentified: pick('unidentified'), note: pick('note') };
}

/**
 * 2026 탭의 열이 밀렸는지 값의 모양으로 확인한다(머리글 문구는 확인하지 않는다).
 * 이름이 있는 줄의 절반 이상에 전화번호가 있어야 하고, 문자 거부 칸에는 짧은 표시만 있어야 한다.
 */
function assertCarryOverShape_(rows, phoneIndex, label, optOutIndex) {
  const named = rows.filter(function (row) { return row.some(function (cell) { return !carryOverBlank_(cell); }); });
  if (!named.length) return;
  const phones = named.filter(function (row) { return carryOverPhoneKey_(row[phoneIndex]).length >= 9; });
  const longMarks = optOutIndex === undefined ? [] : named.filter(function (row) {
    return String(row[optOutIndex] || '').trim().length > 3;
  });
  if (phones.length * 2 < named.length || longMarks.length) {
    throw new Error(REGISTRATION_CARRY_OVER.year + ' ' + label + '의 열 배치가 달라 보여 이어받기를 멈췄습니다. 전화번호·문자 거부 열이 밀렸는지 확인해 주세요.');
  }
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

/** 연도 없는 'M/d'는 호출자가 정한 해 또는 이전 회기로 읽는다. */
function parseCarryOverDate_(value, shortYear = REGISTRATION_CARRY_OVER.year) {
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
    year = shortYear; month = Number(match[1]); day = Number(match[2]);
  }
  const date = new Date(year, month - 1, day);
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) {
    return null;
  }
  return date;
}

/**
 * 2026 군·팀을 팀 이름으로 현재 편성에 맞춘다. 군 글자로는 정하지 않는다.
 * 팀을 찾지 못하면 바뀐 팀 이름 표(teamRenames)의 새 이름으로 한 번 더 찾는다.
 * 설정이 없으면 그대로 두고, 찾지 못하면 '신군(2026)'처럼 표시해 미배정으로 센다.
 */
function mapCarryOverGroup_(rawGroup, rawTeam, configuration) {
  const group = String(rawGroup || '').trim();
  const team = String(rawTeam || '').trim();
  if (!configuration) return { group: group, team: team, mapped: true };
  const teamKey = team.normalize('NFC').replace(/\([^)]*\)$/, '').trim();
  const ownersOf = function (name) {
    return name ? configuration.groups.filter(function (candidate) {
      return (candidate.teams || []).some(function (item) {
        return String(item).normalize('NFC') === name;
      });
    }) : [];
  };
  let mappedTeam = teamKey;
  let owners = ownersOf(teamKey);
  const renames = REGISTRATION_CARRY_OVER.teamRenames || {};
  if (!owners.length && Object.prototype.hasOwnProperty.call(renames, teamKey)) {
    mappedTeam = String(renames[teamKey]).normalize('NFC');
    owners = ownersOf(mappedTeam);
  }
  if (owners.length === 1) {
    return { group: owners[0].label || owners[0].key, team: mappedTeam, mapped: true };
  }
  const groupOnly = REGISTRATION_CARRY_OVER.teamGroupOnly || {};
  if (!owners.length && Object.prototype.hasOwnProperty.call(groupOnly, teamKey)) {
    const target = configuration.groups.filter(function (candidate) { return candidate.key === groupOnly[teamKey]; })[0];
    if (target) return { group: target.label || target.key, team: team, mapped: true };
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
  const empty = {
    rows: [], manualByPhone: new Map(), windowPhones: new Set(),
    carried: 0, unmapped: 0, undated: 0, future: 0, sharedPhone: 0, skipped: false
  };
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

  // 열 검사는 기간 안(또는 등록일을 읽을 수 없는) 줄만 본다. 기간 밖의 옛 기록 때문에 멈추지 않는다.
  function inWindow(dateValue) {
    const date = parseCarryOverDate_(dateValue);
    return !date || date >= start;
  }
  assertCarryOverShape_(sourceRows.filter(function (row) { return !carryOverBlank_(row[5]) && inWindow(row[1]); }), 9,
    '`' + REGISTRATION_CARRY_OVER.registrationSheetName + '`');
  assertCarryOverShape_(completionRows.filter(function (row) { return !carryOverBlank_(row[4]) && inWindow(row[7]); }), 6,
    '`' + REGISTRATION_CARRY_OVER.completionSheetName + '`', 12);

  // 같은 전화번호라도 이름이 다르면 다른 사람이다(가족이 번호를 같이 쓰는 경우).
  const currentNamesByPhone = new Map();
  (currentRegistrationRows || []).forEach(function (row) {
    const phone = carryOverPhoneKey_(row[9]);
    if (!phone) return;
    if (!currentNamesByPhone.has(phone)) currentNamesByPhone.set(phone, new Set());
    currentNamesByPhone.get(phone).add(fullRegistrationNameKey_(row[5]));
  });
  const todayStart = carryOverIsDate_(today) ? new Date(today.getTime()) : new Date();
  todayStart.setHours(0, 0, 0, 0);

  const result = Object.assign({}, empty, { manualByPhone: new Map(), windowPhones: new Set() });
  sourceRows.forEach(function (row, index) {
    const name = String(row[5] || '').trim();
    const phone = carryOverPhoneKey_(row[9]);
    if (!name && !phone) return;
    const date = parseCarryOverDate_(row[1]);
    if (date && date < start) return;
    // 실행일보다 늦은 등록일은 잘못 적은 값이라 넣지 않는다. 오늘은 넣는다.
    if (date && date > todayStart) { result.future += 1; return; }
    // 기간 안의 2026 등록자는 2027에도 등록돼 있어도 2026 문자 거부를 확인해야 하므로 기억해 둔다.
    if (phone) result.windowPhones.add(phone);
    const sameNames = phone ? currentNamesByPhone.get(phone) : null;
    if (sameNames) {
      if (sameNames.has(fullRegistrationNameKey_(row[5]))) return;
      result.sharedPhone += 1;
    }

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
    const phone = carryOverPhoneKey_(row[6]);
    if (!phone) return;
    if (!result.manualByPhone.has(phone)) result.manualByPhone.set(phone, []);
    result.manualByPhone.get(phone).push({
      messageOptOut: row[12],
      unidentified: row[13],
      note: row[14],
      nameKey: fullRegistrationNameKey_(row[4])
    });
  });
  return result;
}

/** 관리자 전체 보고에 붙이는 이어받기 요약. 이어받은 줄이 없으면 비운다. */
function createCarryOverReportText_(syncResult) {
  const info = syncResult && syncResult.carryOver;
  if (!info || info.skipped || !(info.carried || info.future || info.sharedPhone)) return '';
  return '\n[' + REGISTRATION_CARRY_OVER.year + ' 등록자 이어받기]\n' +
    '최근 ' + REGISTRATION_CARRY_OVER.weeksLimit + '주 안의 ' + REGISTRATION_CARRY_OVER.year +
    ' 등록자 ' + info.carried + '명을 함께 셌습니다.\n' +
    '2027 군을 찾지 못해 미배정으로 센 인원: ' + info.unmapped + '명\n' +
    '등록일을 읽지 못한 인원: ' + info.undated + '명\n' +
    (info.future ? '등록일이 오늘보다 늦어 제외한 인원: ' + info.future + '명 (등록일을 확인해 주세요)\n' : '') +
    (info.sharedPhone ? '2027 명단에 같은 전화번호로 이름이 다른 사람이 있어 둘 다 센 인원: ' + info.sharedPhone + '명 (확인 필요)\n' : '');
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
