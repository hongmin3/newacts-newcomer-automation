const COMPLETION_REPORT_START_DATE = '2026-12-20';

/**
 * 등록 명단과 교육 출석을 결합해 수료현황과 주간 통계를 생성합니다.
 * 등록 시트의 군/팀/전화번호는 자동으로 덮어쓰지 않고 불일치 보고만 합니다.
 */
function runRegistrationReportingTrigger() {
  if (!REGISTRATION_AUTOMATION.active) {
    console.log('등록 자동화가 비활성 상태라 수료 리포트를 실행하지 않았습니다.');
    return;
  }
  return watchRegistrationRun_('COMPLETION_REPORT', function () {
    return withRegistrationLock_(function () {
      if (typeof writeRegistrationCompletionScope_ === 'function') {
        try { writeRegistrationCompletionScope_(); }
        catch (_) { console.log('수료 범위 연결을 갱신하지 못했습니다.'); }
      }
      return runRegistrationReporting_({
        dryRun: false,
        sendEmail: true,
        label: '정기 실행'
      });
    });
  });
}
/**
 * 기존 설치형 트리거 함수명 호환용.
 */
function runSystem() {
  return runRegistrationReportingTrigger();
}

function previewRegistrationReporting() {
  return withRegistrationLock_(function () {
    const result = runRegistrationReporting_({
      dryRun: true,
      sendEmail: false,
      label: '미리보기'
    });
    console.log(JSON.stringify(summarizeRegistrationExecution_(result)));
    return result;
  });
}

/**
 * 사용자 승인 후에만 실행합니다. 테스트 메일은 본인 한 명에게만 갑니다.
 */
function runRegistrationReportingTest() {
  return withRegistrationLock_(function () {
    return runRegistrationReporting_({
      dryRun: true,
      sendEmail: true,
      forceTestRecipient: true,
      label: '승인된 테스트(미리보기)'
    });
  });
}

function runRegistrationReporting_(options) {
  const recipients = registrationReportingRecipients_(options);
  const { previewRows, ...syncResult } = syncCompletionData_({ dryRun: options.dryRun });
  const reportResult = buildAndSendWeeklyReports_({
    sendEmail: options.sendEmail,
    forceTestRecipient: Boolean(options.forceTestRecipient),
    recipients: recipients,
    syncResult: syncResult,
    previewRows: previewRows,
    label: options.label
  });

  const result = {
    dryRun: Boolean(options.dryRun),
    sync: syncResult,
    report: reportResult
  };

  if (!options.dryRun) writeCompletionLog_(result);
  assertCompletionReportsSent_(reportResult);
  return result;
}

/** 실행 로그를 남긴 뒤 실패를 알린다. 실패 알림은 Apps Script 실행 조건이 보낸다. */
function assertCompletionReportsSent_(report) {
  if (report.failed && report.failed.length) {
    throw new Error('군별 수료 보고 ' + report.failed.length + '건을 보내지 못했습니다. ' + report.failed.join(' / '));
  }
}

/**
 * 기존 수동 함수명 호환용.
 */
function syncNewFamilyData() {
  if (!REGISTRATION_AUTOMATION.active &&
      REGISTRATION_AUTOMATION.mode === 'PRODUCTION') {
    throw new Error('등록 자동화가 비활성 상태입니다.');
  }
  return withRegistrationLock_(function () {
    const result = syncCompletionData_({ dryRun: false });
    console.log(JSON.stringify(summarizeRegistrationExecution_(result)));
    return result;
  });
}

function syncCompletionData_(options) {
  const registrationSS = getRegistrationSpreadsheet_();
  const educationSS = SpreadsheetApp.openById(
    REGISTRATION_AUTOMATION.educationSpreadsheetId
  );
  const registrationSheet = registrationSS.getSheetByName(
    REGISTRATION_AUTOMATION.registrationSheetName
  );
  const completionSheet = registrationSS.getSheetByName(
    REGISTRATION_AUTOMATION.completionSheetName
  );
  const educationSheet = educationSS.getSheetByName(
    REGISTRATION_AUTOMATION.educationSheetName
  );

  if (!registrationSheet || !completionSheet || !educationSheet) {
    throw new Error('등록/수료/교육 시트 중 하나를 찾을 수 없습니다.');
  }

  const registrationRows = registrationSheet.getLastRow() > 1
    ? registrationSheet
      .getRange(
        2, 1, registrationSheet.getLastRow() - 1,
        Math.max(registrationSheet.getLastColumn(), 11)
      )
      .getValues()
    : [];
  const educationRows = educationSheet.getLastRow() > 1
    ? educationSheet
      .getRange(
        2, 1, educationSheet.getLastRow() - 1,
        Math.max(educationSheet.getLastColumn(), 13)
      )
      .getValues()
    : [];
  const oldCompletionRows = completionSheet.getLastRow() > 1
    ? completionSheet
      .getRange(2, 1, completionSheet.getLastRow() - 1, 15)
      .getValues()
    : [];

  // REQ-CARRY-001: 최근 2026 등록자. 읽지 못하면 여기서 멈춰 아래 쓰기를 하지 않는다.
  const carryOver = readCarryOverRegistrations_(
    registrationRows, readRegistrationOrg_(), options.today
  );
  const sources = carryOver.rows.map(function (item) {
    return {
      row: item.row,
      label: REGISTRATION_CARRY_OVER.year + ' 파일 ' + item.sourceRow + '행',
      carried: true,
      originalGroup: item.originalGroup,
      originalTeam: item.originalTeam
    };
  }).concat(registrationRows.map(function (row, index) {
    return { row: row, label: index + 2, carried: false };
  }));

  const educationByPhone = new Map();

  educationRows.forEach(function (row, index) {
    addRegistrationIndex_(
      educationByPhone,
      carryOverPhoneKey_(row[6]),
      { index: index, row: row }
    );
  });

  // 한 번호로 이름이 다른 여러 명이 등록하면 교육 기록의 이름과 같은 사람에게만 붙인다.
  const namesByPhone = new Map();
  sources.forEach(function (source) {
    const phone = carryOverPhoneKey_(source.row[9]);
    if (!phone) return;
    if (!namesByPhone.has(phone)) namesByPhone.set(phone, new Set());
    namesByPhone.get(phone).add(fullRegistrationNameKey_(source.row[5]));
  });
  const organization = readRegistrationOrg_();

  const output = [];
  const pending = [];
  const result = {
    registrations: 0,
    matched: 0,
    unmatched: [],
    ambiguous: [],
    discrepancies: [],
    preservedManualRows: 0,
    outputRows: 0,
    carryOver: {
      carried: carryOver.carried,
      unmapped: carryOver.unmapped,
      undated: carryOver.undated,
      future: carryOver.future,
      sharedPhone: carryOver.sharedPhone,
      skipped: carryOver.skipped
    }
  };

  sources.forEach(function (source) {
    const row = source.row;
    const name = String(row[5] || '').trim();
    const phoneKey = carryOverPhoneKey_(row[9]);
    if (!name && !phoneKey) return;
    result.registrations += 1;

    const matches = phoneKey ? (educationByPhone.get(phoneKey) || []) : [];
    let educationRow = null;

    const sharedByOthers = matches.length === 1 && namesByPhone.get(phoneKey).size > 1 &&
      fullRegistrationNameKey_(matches[0].row[4]) !== fullRegistrationNameKey_(name);

    if (sharedByOthers) {
      result.ambiguous.push({
        registrationRow: source.label,
        name: name,
        reason: '같은 전화번호로 등록한 다른 사람의 교육 기록만 있음'
      });
    } else if (matches.length === 1) {
      educationRow = matches[0].row;
      result.matched += 1;
    } else if (matches.length > 1) {
      result.ambiguous.push({
        registrationRow: source.label,
        name: name,
        reason: '교육 시트에 같은 전화번호가 여러 행 존재'
      });
    } else {
      result.unmatched.push({
        registrationRow: source.label,
        name: name,
        reason: phoneKey ? '교육 시트에서 전화번호를 찾지 못함' : '전화번호 없음'
      });
    }

    if (educationRow) {
      const educationGroup = String(educationRow[2] || '').trim();
      const educationTeam = String(educationRow[3] || '').trim();
      // 이어받은 줄은 2027 군으로 바뀌었으므로 2026 원래 값으로 교육 시트와 비교한다.
      const registrationGroup = source.carried ? source.originalGroup : String(row[3] || '').trim();
      const registrationTeam = source.carried ? source.originalTeam : String(row[4] || '').trim();

      // '예군'과 '예'처럼 표기만 다른 값은 같은 군으로 본다. 이어받은 줄은 2026 글자끼리 비교한다.
      const groupKey = function (value) {
        return (!source.carried && registrationGroupKey_(value, organization)) || value;
      };
      if (educationGroup && groupKey(educationGroup) !== groupKey(registrationGroup)) {
        result.discrepancies.push({
          registrationRow: source.label,
          name: name,
          field: '군',
          registrationValue: registrationGroup,
          educationValue: educationGroup
        });
      }
      if (educationTeam && educationTeam !== registrationTeam) {
        result.discrepancies.push({
          registrationRow: source.label,
          name: name,
          field: '팀',
          registrationValue: registrationTeam,
          educationValue: educationTeam
        });
      }
    }

    // 수동 입력(M~O)은 쓰기 직전에 다시 읽은 2027 수료현황으로 채운다(아래 fillManual).
    pending.push({
      key: phoneKey,
      name: fullRegistrationNameKey_(name),
      windowed: Boolean(phoneKey && carryOver.windowPhones.has(phoneKey))
    });

    output.push([
      output.length + 1,
      row[3],
      row[4],
      row[2],
      row[5],
      row[6],
      row[9],
      row[1],
      educationRow ? educationRow[7] : '',
      educationRow ? educationRow[8] : '',
      educationRow ? educationRow[9] : '',
      educationRow ? educationRow[10] : '',
      '',
      '',
      ''
    ]);
  });

  result.outputRows = output.length;

  // 수동 입력(M~O)은 쓰기 직전의 2027 수료현황에서 다시 읽는다. 처음 읽은 뒤 담당자가
  // 적은 문자 거부가 이번 쓰기로 덮이지 않게 하기 위해서다. 미리보기는 처음 읽은 값을 쓴다.
  let manualRows = oldCompletionRows;
  if (!options.dryRun) {
    const lastRow = completionSheet.getLastRow();
    manualRows = lastRow > 1 ? completionSheet.getRange(2, 1, lastRow - 1, 15).getValues() : [];
    if (trimTrailingBlankRows_(manualRows).length !== trimTrailingBlankRows_(oldCompletionRows).length) {
      // 읽는 사이에 줄이 늘거나 줄었다. 그 줄을 모르는 채로 쓰면 덮이므로 멈추고 다음 실행에 맡긴다.
      throw new Error('실행 도중 수료현황의 줄 수가 바뀌어 이번 동기화를 멈췄습니다. 다시 실행해 주세요.');
    }
  }
  const manualByPhone = new Map();
  manualRows.forEach(function (row) {
    const phone = carryOverPhoneKey_(row[6]);
    if (!phone) return;
    if (!manualByPhone.has(phone)) manualByPhone.set(phone, []);
    manualByPhone.get(phone).push({ messageOptOut: row[12], unidentified: row[13], note: row[14] });
  });
  output.forEach(function (outRow, index) {
    const meta = pending[index];
    if (!meta.key) return;
    const merged = mergeCarryOverManual_(
      manualByPhone.get(meta.key) || [],
      meta.windowed ? (carryOver.manualByPhone.get(meta.key) || []) : [],
      meta.name
    );
    outRow[12] = merged.messageOptOut;
    outRow[13] = merged.unidentified;
    outRow[14] = merged.note;
    if (!carryOverBlank_(merged.messageOptOut) || !carryOverBlank_(merged.unidentified) || !carryOverBlank_(merged.note)) {
      result.preservedManualRows += 1;
    }
  });

  if (!options.dryRun) {
    // 기존 수동값을 지운 뒤 쓰지 않는다. 결과와 남는 빈 행을 한 요청으로 교체한다.
    const writeCount = Math.max(manualRows.length, output.length);
    // 마지막으로 한 번 더 줄 수를 확인한다. 재조회 사이에 늘어난 줄을 덮지 않기 위해서다.
    if (completionSheet.getLastRow() - 1 > manualRows.length &&
      trimTrailingBlankRows_(completionSheet.getRange(2, 1, completionSheet.getLastRow() - 1, 15).getValues()).length > manualRows.length) {
      throw new Error('실행 도중 수료현황의 줄 수가 바뀌어 이번 동기화를 멈췄습니다. 다시 실행해 주세요.');
    }
    ensureRegistrationRows_(completionSheet, writeCount + 1);
    if (writeCount > 0) {
      const replacement = output.concat(Array.from(
        { length: writeCount - output.length }, function () { return new Array(15).fill(''); }
      ));
      completionSheet.getRange(2, 1, writeCount, 15).setValues(replacement);
    }
  } else {
    result.previewRows = output;
  }

  return result;
}

/** A:O 안이 모두 빈 아래쪽 줄을 뺀다. 명단 밖(P열 이후 등)의 메모 때문에 줄 수가 달라 보이는 것을 막는다. */
function trimTrailingBlankRows_(rows) {
  let end = rows.length;
  while (end > 0 && rows[end - 1].every(function (cell) { return String(cell === undefined || cell === null ? '' : cell).trim() === ''; })) end -= 1;
  return rows.slice(0, end);
}

function buildAndSendWeeklyReports_(options) {
  if (options.sendEmail) registrationContacts_();
  let rows = options.previewRows;
  if (!rows) {
    const sheet = getRegistrationSpreadsheet_().getSheetByName(REGISTRATION_AUTOMATION.completionSheetName);
    if (!sheet) throw new Error('새가족교육 수료현황 시트를 찾을 수 없습니다.');
    const lastRow = sheet.getLastRow();
    rows = lastRow > 1 ? sheet.getRange(2, 1, lastRow - 1, 15).getValues() : [];
  }

  const total = createCompletionStats_();
  const byGroup = Object.create(null);
  const configuration = readRegistrationOrg_();
  const groups = configuration ? registrationGroups_(configuration) :
    Object.keys(REGISTRATION_AUTOMATION.groupRecipients).map(function (key) {
      return { key: key, label: key + '군', recipient: REGISTRATION_AUTOMATION.groupRecipients[key] };
    });

  rows.forEach(function (row) {
    if (!String(row[4] || '').trim() && !normalizeRegistrationPhone_(row[6])) return;
    const completionDate = carryOverBlank_(row[11]) ? null : completionReportDateKey_(row[11]);

    const group = configuration ? registrationGroupKeyForRow_(row[1], row[2], configuration) || '미배정' :
      String(row[1] || '').trim().charAt(0);
    if (!byGroup[group]) byGroup[group] = createCompletionStats_();
    if (completionDate && completionDate < COMPLETION_REPORT_START_DATE) {
      total.completedEarlier += 1;
      byGroup[group].completedEarlier += 1;
      return;
    }
    updateCompletionStats_(total, row, Boolean(configuration && group === '미배정'), completionDate);
    updateCompletionStats_(byGroup[group], row, true, completionDate);
  });

  [total].concat(Object.values(byGroup)).forEach(function (stats) {
    Object.values(stats.members).forEach(function (members) {
      members.sort(function (left, right) {
        if (!left.team || !right.team) return Number(!left.team) - Number(!right.team);
        return left.team.localeCompare(right.team, 'ko');
      });
    });
  });

  const report = {
    total: total,
    byGroup: byGroup,
    discrepancies: options.syncResult ? options.syncResult.discrepancies.length : 0,
    ambiguous: options.syncResult ? options.syncResult.ambiguous.length : 0,
    unmatched: options.syncResult ? options.syncResult.unmatched.length : 0
  };

  const recipients = options.recipients || registrationReportingRecipients_(options);
  // 군별 담당자 메일이 없어 보고를 받지 못할 군. 미리보기에서도 보이도록 발송 전에 계산한다.
  report.noRecipient = groups.filter(function (group) {
    const stats = byGroup[group.key];
    return stats && stats.registered + stats.undatedCompletions > 0 && (recipients && recipients.groups
      ? !recipients.groups.get(group.key).length : !String(group.recipient || '').trim());
  }).map(function (group) { return group.label; });
  report.held = Boolean(recipients && recipients.held);
  if (!options.sendEmail) return report;

  const adminHtml = createCompletionReportHtml_(
    '전체',
    total,
    options.syncResult,
    byGroup,
    configuration ? groups.concat([{ key: '미배정', label: '미배정' }]) : groups,
    report
  );
  sendRegistrationEmail_({
    recipients: recipients.admins,
    delivery: recipients.settings && mailRoutingDelivery_(recipients.settings, 'COMPLETION_ADMIN', '', recipients.day),
    subject: '[새가족부] 전체 새가족교육 현황 - ' + options.label,
    body: createCompletionReportText_('전체', total, options.syncResult, report),
    htmlBody: adminHtml,
    forceTestRecipient: Boolean(options.forceTestRecipient)
  });

  if (options.forceTestRecipient || REGISTRATION_AUTOMATION.mode !== 'PRODUCTION') return report;
  const failed = [];
  groups.forEach(function (group) {
    const stats = byGroup[group.key];
    if (!stats || stats.registered + stats.undatedCompletions === 0) return;
    // 군 담당자 메일이 비어 있으면 그 군의 보고만 보내지 않는다(report.noRecipient에 이미 담겼다).
    const targets = recipients.groups.get(group.key);
    if (!targets.length) return;
    // 한 군의 발송이 실패해도 나머지 군은 보낸다.
    try {
      sendRegistrationEmail_({
        recipients: targets,
        delivery: recipients.settings &&
          mailRoutingDelivery_(recipients.settings, 'COMPLETION_ARMY', mailRouteGroupId_(group), recipients.day),
        subject: '[새가족부] ' + group.label + ' 새가족교육 수료 통계',
        body: createCompletionReportText_(group.label, stats, null),
        htmlBody: createCompletionReportHtml_(group.label, stats, null, null),
        forceTestRecipient: Boolean(options.forceTestRecipient)
      });
    } catch (error) {
      failed.push(group.label + ': ' + error.message);
    }
  });
  report.failed = failed;

  return report;
}

function registrationReportingRecipients_(options) {
  const preview = options.sendEmail === false;
  const test = options.forceTestRecipient || REGISTRATION_AUTOMATION.mode !== 'PRODUCTION';
  if (test) return { admins: preview ? [] : registrationMailRecipients_('COMPLETION_ADMIN', true), groups: null };
  const settings = preview ? readRegistrationMailPreview_() : registrationMailSnapshot_(false);
  const organization = readRegistrationOrg_();
  const configured = completionHasApproval_(settings);
  const approved = configured && settings.completionScope;
  let actual;
  if (approved) {
    try { actual = registrationCompletionScope_(organization, approved.sourceVersion); }
    catch (_) { console.log('현재 수료 보고 범위를 확인하지 못했습니다.'); }
  }
  const held = configured && (approved ? !actual || !isCompletionMailScope_(approved) || approved.version !== actual.version :
    settings.orgVersion !== String(organization && organization.id || 'legacy'));
  if (held) console.log('수신자 적용판과 군 편성이 달라 군별 수료 메일을 보류합니다.');
  const groups = new Map();
  const groupIds = actual && new Map(actual.groups.map(function (group) { return [group.key,group.id]; }));
  const scopedSettings = actual ? Object.assign({},settings,{groups:actual.groups}) : settings;
  registrationGroups_(organization).forEach(function (group) {
    const address = String(group.recipient || '').trim();
    const existing = address ? [address] : [];
    groups.set(group.key, held ? [] : configured
      ? resolveMailRecipients_(scopedSettings, 'COMPLETION_ARMY',
        groupIds && groupIds.get(group.key) || mailRouteGroupId_(group), existing)
      : existing);
  });
  return { admins: preview ? [] : registrationMailRecipients_('COMPLETION_ADMIN', false, settings), groups: groups, held: Boolean(held),
    settings: settings, day: settings ? registrationMailDate_() : '' };
}

/**
 * 기존 수동 함수명 호환용.
 */
function sendWeeklyReports() {
  if (!REGISTRATION_AUTOMATION.active &&
      REGISTRATION_AUTOMATION.mode === 'PRODUCTION') {
    throw new Error('등록 자동화가 비활성 상태입니다.');
  }
  return withRegistrationLock_(function () {
    const report = buildAndSendWeeklyReports_({
      sendEmail: true,
      forceTestRecipient: false,
      syncResult: null,
      label: '수동 실행'
    });
    assertCompletionReportsSent_(report);
    return report;
  });
}

function createCompletionStats_() {
  return {
    registered: 0,
    participated: 0,
    completed: 0,
    inProgress: 0,
    notStarted: 0,
    undatedCompletions: 0,
    completedEarlier: 0,
    members: {
      completed: [],
      inProgress: [],
      notStarted: []
    }
  };
}

function updateCompletionStats_(stats, row, collectMembers, completionDate) {
  if (completionDate === '') {
    stats.undatedCompletions += 1;
    return;
  }
  stats.registered += 1;
  const weekValues = [row[8], row[9], row[10], row[11]];
  const weeks = weekValues.map(function (value) {
    return String(value || '').trim() !== '';
  });
  if (weeks.some(Boolean)) stats.participated += 1;
  let status = 'notStarted';
  if (weeks[3]) {
    stats.completed += 1;
    status = 'completed';
  } else if (weeks.some(Boolean)) {
    stats.inProgress += 1;
    status = 'inProgress';
  } else {
    stats.notStarted += 1;
  }

  if (collectMembers) {
    stats.members[status].push({
      name: String(row[4] || '').trim(),
      team: String(row[2] || '').trim(),
      phone: formatRegistrationPhone_(row[6]),
      relevantDate: status === 'completed'
        ? completionDate
        : status === 'inProgress'
          ? findLastEducationDate_(weekValues)
          : formatRegistrationReportDate_(row[7])
    });
  }
}

/** 비율의 분모가 전체 등록과 다른 이유를 보고마다 적는다(REQ-REPORT-001). */
function createCompletionScopeText_(stats) {
  const all = stats.registered + stats.undatedCompletions + stats.completedEarlier;
  return '전체 ' + all + '명 중 ' + COMPLETION_REPORT_START_DATE + ' 전에 수료한 ' + stats.completedEarlier +
    '명' + (stats.undatedCompletions ? '과 수료일 확인이 필요한 ' + stats.undatedCompletions + '명' : '') +
    '을 뺀 ' + stats.registered + '명으로 계산했습니다.';
}

/** 군별 보고를 받지 못한 군과 교육 기록을 찾지 못한 건수를 관리자에게 알린다. */
function createCompletionNoticeLines_(report, syncResult) {
  const lines = [];
  if (report && report.held) lines.push('군별 보고 보류: 군 편성이 바뀌어 군별 메일을 보내지 않았습니다. 새가족 알림 관리에서 군별 수료 수신자를 다시 적용해 주세요.');
  else if (report && report.noRecipient.length) lines.push('담당자 메일이 없어 군별 보고를 보내지 않은 군: ' + report.noRecipient.join(', '));
  if (syncResult) {
    lines.push('중복 전화번호: ' + syncResult.ambiguous.length + '건');
    lines.push('교육 미매칭: ' + syncResult.unmatched.length + '건');
    if (syncResult.ambiguous.length + syncResult.unmatched.length) {
      lines.push('위 두 경우는 교육 기록을 붙이지 못해 미시작으로 셌습니다. 전화번호를 확인해 주세요.');
    }
  }
  return lines;
}

function createCompletionReportText_(title, stats, syncResult, report) {
  const participationRate = stats.registered
    ? (stats.participated / stats.registered * 100).toFixed(1)
    : '0.0';
  const completionRate = stats.registered
    ? (stats.completed / stats.registered * 100).toFixed(1)
    : '0.0';
  let text = '';
  text += title + ' 새가족교육 현황\n';
  text += createCompletionScopeText_(stats) + '\n';
  text += '집계 대상: ' + stats.registered + '명\n';
  text += '교육 참여: ' + stats.participated + '명\n';
  text += '수료: ' + stats.completed + '명\n';
  text += '진행 중: ' + stats.inProgress + '명\n';
  text += '미시작: ' + stats.notStarted + '명\n';
  if (stats.undatedCompletions) text += '수료일 확인 필요: ' + stats.undatedCompletions + '명\n';
  text += '1회 이상 교육 참여율: ' + participationRate + '%\n';
  text += '수료율: ' + completionRate + '%\n';
  if (syncResult) {
    text += '\n[등록 정보 확인 필요]\n';
    text += '등록 시트와 교육 시트의 군/팀 값이 서로 다른 항목: ' +
      syncResult.discrepancies.length + '건\n';
    text += '자동화는 어느 값이 맞는지 판단하지 않고 등록 시트 값을 그대로 유지했습니다.\n';
    text += '실제 소속을 확인하여 잘못된 시트 값을 직접 수정해 주세요.\n';
    text += createCarryOverReportText_(syncResult);
  }
  const notices = createCompletionNoticeLines_(report, syncResult);
  if (notices.length) text += '\n' + notices.join('\n') + '\n';
  return text;
}

function createCompletionReportHtml_(title, stats, syncResult, groupStats, groups, report) {
  const participationRate = stats.registered
    ? (stats.participated / stats.registered * 100).toFixed(1)
    : '0.0';
  const completionRate = stats.registered
    ? (stats.completed / stats.registered * 100).toFixed(1)
    : '0.0';
  let html = '<div style="max-width:900px;margin:0 auto;font-family:Malgun Gothic,Arial,sans-serif;color:#1f2937;text-align:center">';
  html += '<h2 style="margin:0 0 16px;color:#111827;text-align:center">' +
    escapeRegistrationHtml_(title) + ' 새가족교육 현황</h2>';
  html += '<table role="presentation" style="width:100%;border-collapse:separate;border-spacing:8px;margin:0 0 22px">';
  html += '<tr>' +
    createCompletionSummaryCell_('집계 대상', stats.registered, '#f3f4f6') +
    createCompletionSummaryCell_('교육 참여', stats.participated, '#dbeafe') +
    createCompletionSummaryCell_('수료', stats.completed, '#dcfce7') +
    createCompletionSummaryCell_('진행 중', stats.inProgress, '#fef3c7') +
    createCompletionSummaryCell_('미시작', stats.notStarted, '#fee2e2') +
    createCompletionSummaryCell_('1회 이상 참여율', participationRate + '%', '#cffafe') +
    createCompletionSummaryCell_('수료율', completionRate + '%', '#ede9fe') +
    '</tr></table>';
  html += '<p>' + escapeRegistrationHtml_(createCompletionScopeText_(stats)) + '</p>';
  if (stats.undatedCompletions) {
    html += '<p>수료일 확인 필요: ' + stats.undatedCompletions + '명</p>';
  }
  createCompletionNoticeLines_(report, syncResult).forEach(function (line) {
    html += '<p style="margin:0 0 4px">' + escapeRegistrationHtml_(line) + '</p>';
  });

  if (groupStats) {
    html += createCompletionGroupSummaryTable_(groupStats, groups);
  }

  const memberCount = stats.members
    ? stats.members.completed.length + stats.members.inProgress.length +
      stats.members.notStarted.length
    : 0;
  if (memberCount > 0) {
    // 전체 보고의 명단은 군별 메일을 받을 담당자가 없는 군 미배정자만 담는다.
    if (groupStats) html += '<h3 style="margin:24px 0 0;text-align:center">군 미배정 명단 (전체 인원이 아닙니다)</h3>';
    html += createCompletionMemberTable_('수료', '수료일', stats.members.completed, '#166534', '#f0fdf4');
    html += createCompletionMemberTable_('진행 중', '마지막 교육일', stats.members.inProgress, '#92400e', '#fffbeb');
    html += createCompletionMemberTable_('미시작', '등록일', stats.members.notStarted, '#991b1b', '#fef2f2');
  }

  if (syncResult) html += createCarryOverReportHtml_(syncResult);

  if (syncResult && syncResult.discrepancies.length) {
    html += '<div style="margin-top:28px;padding:16px;background:#fff7ed;border:1px solid #fed7aa;border-radius:8px;text-align:center">';
    html += '<h3 style="margin:0 0 10px;color:#9a3412;text-align:center">등록 정보와 교육 응답이 다른 항목</h3>';
    html += '<p style="margin:0 0 8px;line-height:1.6;text-align:center">아래 인원은 등록 새가족 시트의 군·팀과 교육 출석 시트에 입력된 군·팀이 서로 다릅니다.</p>';
    html += '<p style="margin:0 0 14px;line-height:1.6;text-align:center"><strong>자동화는 등록 정보를 덮어쓰지 않고 기존 등록 값을 유지했습니다.</strong><br>실제 소속을 확인한 뒤 등록 시트 또는 교육 시트 중 잘못된 값을 직접 수정해 주세요.</p>';
    html += '<table style="width:100%;margin:0 auto;border-collapse:collapse;text-align:center;font-size:13px">';
    html += '<thead><tr style="background:#ffedd5">' +
      '<th style="padding:8px;border:1px solid #fdba74;text-align:center">이름</th>' +
      '<th style="padding:8px;border:1px solid #fdba74;text-align:center">확인 항목</th>' +
      '<th style="padding:8px;border:1px solid #fdba74;text-align:center">현재 등록 값(유지됨)</th>' +
      '<th style="padding:8px;border:1px solid #fdba74;text-align:center">교육 시트 입력 값</th>' +
      '</tr></thead><tbody>';
    syncResult.discrepancies.slice(0, 100).forEach(function (item) {
      html += '<tr>' +
        createCompletionTableCell_(item.name, 'center') +
        createCompletionTableCell_(item.field, 'center') +
        createCompletionTableCell_(item.registrationValue || '(빈값)', 'center') +
        createCompletionTableCell_(item.educationValue || '(빈값)', 'center') +
        '</tr>';
    });
    html += '</tbody></table>';
    if (syncResult.discrepancies.length > 100) {
      html += '<p style="margin:10px 0 0;text-align:center">메일에는 처음 100건만 표시했습니다. 전체 내역은 등록 시트와 수료현황 시트에서 확인해 주세요.</p>';
    }
    html += '</div>';
  }
  return html + '</div>';
}

function createCompletionSummaryCell_(label, value, background) {
  return '<td style="padding:12px 8px;text-align:center;background:' + background +
    ';border-radius:8px"><div style="font-size:12px;color:#6b7280">' +
    escapeRegistrationHtml_(label) + '</div><div style="margin-top:4px;font-size:20px;font-weight:700">' +
    escapeRegistrationHtml_(value) + '</div></td>';
}

function createCompletionGroupSummaryTable_(groupStats, groups) {
  let html = '<h3 style="margin:24px 0 8px;color:#1f2937;text-align:center">군별 교육 현황</h3>';
  html += '<table style="width:100%;margin:0 auto;border-collapse:collapse;font-size:13px;text-align:center">';
  html += '<thead><tr style="background:#eef2ff">' +
    '<th style="padding:9px;border:1px solid #c7d2fe;text-align:center">군</th>' +
    '<th style="padding:9px;border:1px solid #c7d2fe;text-align:center">집계 대상</th>' +
    '<th style="padding:9px;border:1px solid #c7d2fe;text-align:center">1회 이상 참여</th>' +
    '<th style="padding:9px;border:1px solid #c7d2fe;text-align:center">참여율</th>' +
    '<th style="padding:9px;border:1px solid #c7d2fe;text-align:center">수료</th>' +
    '<th style="padding:9px;border:1px solid #c7d2fe;text-align:center">진행 중</th>' +
    '<th style="padding:9px;border:1px solid #c7d2fe;text-align:center">미시작</th>' +
    '<th style="padding:9px;border:1px solid #c7d2fe;text-align:center">수료율</th>' +
    '<th style="padding:9px;border:1px solid #c7d2fe;text-align:center">이전 수료</th>' +
    '</tr></thead><tbody>';
  groups.forEach(function (group) {
    const item = groupStats[group.key] || createCompletionStats_();
    const participationRate = item.registered
      ? (item.participated / item.registered * 100).toFixed(1) + '%'
      : '0.0%';
    const completionRate = item.registered
      ? (item.completed / item.registered * 100).toFixed(1) + '%'
      : '0.0%';
    html += '<tr>' +
      createCompletionTableCell_(group.label, 'center') +
      createCompletionTableCell_(item.registered, 'center') +
      createCompletionTableCell_(item.participated, 'center') +
      createCompletionTableCell_(participationRate, 'center') +
      createCompletionTableCell_(item.completed, 'center') +
      createCompletionTableCell_(item.inProgress, 'center') +
      createCompletionTableCell_(item.notStarted, 'center') +
      createCompletionTableCell_(completionRate, 'center') +
      createCompletionTableCell_(item.completedEarlier, 'center') +
      '</tr>';
  });
  return html + '</tbody></table>';
}

function createCompletionMemberTable_(label, dateLabel, members, color, background) {
  let html = '<h3 style="margin:24px 0 8px;color:' + color + ';text-align:center">' +
    escapeRegistrationHtml_(label) + ' (' + members.length + '명)</h3>';
  if (!members.length) {
    return html + '<div style="padding:12px;background:' + background +
      ';border-radius:8px;color:#6b7280;text-align:center">대상자가 없습니다.</div>';
  }

  html += '<table style="width:100%;margin:0 auto;border-collapse:collapse;font-size:13px;text-align:center">';
  html += '<thead><tr style="background:' + background + '">' +
    '<th style="padding:9px;border:1px solid #d1d5db;text-align:center">이름</th>' +
    '<th style="padding:9px;border:1px solid #d1d5db;text-align:center">팀</th>' +
    '<th style="padding:9px;border:1px solid #d1d5db;text-align:center">연락처</th>' +
    '<th style="padding:9px;border:1px solid #d1d5db;text-align:center">' +
    escapeRegistrationHtml_(dateLabel) + '</th></tr></thead><tbody>';
  members.forEach(function (member) {
    html += '<tr>' +
      createCompletionTableCell_(member.name, 'center') +
      createCompletionTableCell_(member.team, 'center') +
      createCompletionTableCell_(member.phone, 'center') +
      createCompletionTableCell_(member.relevantDate, 'center') + '</tr>';
  });
  return html + '</tbody></table>';
}

function createCompletionTableCell_(value, align) {
  return '<td style="padding:8px;border:1px solid #e5e7eb;text-align:' + align + '">' +
    escapeRegistrationHtml_(value) + '</td>';
}

function formatRegistrationPhone_(value) {
  const digits = normalizeRegistrationPhone_(value);
  if (digits.length === 11) {
    return digits.slice(0, 3) + '-' + digits.slice(3, 7) + '-' + digits.slice(7);
  }
  if (digits.length === 10) {
    return digits.slice(0, 3) + '-' + digits.slice(3, 6) + '-' + digits.slice(6);
  }
  return String(value || '').trim();
}

function findLastEducationDate_(weekValues) {
  for (let index = weekValues.length - 1; index >= 0; index--) {
    if (String(weekValues[index] || '').trim() !== '') {
      return formatRegistrationReportDate_(weekValues[index]);
    }
  }
  return '날짜 없음';
}

function formatRegistrationReportDate_(value) {
  if (!value || String(value).trim() === '') return '날짜 없음';
  const parsed = parseRegistrationDate_(value);
  if (parsed) {
    return Utilities.formatDate(parsed, 'Asia/Seoul', 'yyyy-MM-dd');
  }
  return String(value).trim();
}

function completionReportDateKey_(value) {
  if (carryOverIsDate_(value)) return Utilities.formatDate(value, 'Asia/Seoul', 'yyyy-MM-dd');
  const text = String(value).trim();
  const short = text.match(/^(\d{1,2})\s*[/.]/);
  const date = parseCarryOverDate_(text, short ? resolveRegistrationYear_(Number(short[1])) : undefined);
  if (!date) return '';
  // 수료는 이미 지난 일이므로 연도 없는 날짜가 오늘보다 늦으면 전년도로 본다.
  if (short && date > new Date()) date.setFullYear(date.getFullYear() - 1);
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0')].join('-');
}

/**
 * 수료 자동화 결과를 숨김 로그 시트에 최신순으로 남깁니다.
 */
function writeCompletionLog_(result) {
  const sheet = getHiddenLogSheet_(
    getRegistrationSpreadsheet_(),
    '수료 자동화 로그',
    ['실행시각', '모드', '등록', '매칭', '미매칭',
      '중복', '불일치', '출력행']
  );

  if (sheet.getLastRow() > 1) sheet.insertRowAfter(1);
  sheet.getRange(2, 1, 1, 8).setValues([[
    new Date(), REGISTRATION_AUTOMATION.mode,
    result.sync.registrations, result.sync.matched,
    result.sync.unmatched.length, result.sync.ambiguous.length,
    result.sync.discrepancies.length, result.sync.outputRows
  ]]);
  sheet.getRange(2, 1).setNumberFormat('yyyy. MM. dd HH:mm:ss');
  return { logged: true };
}
