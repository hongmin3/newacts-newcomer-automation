const MAIL_ROUTE_STATE_HEADER = ['메일 종류 코드', '군 식별 코드', '발송 상태', '메일 종류', '군'];
const MAIL_ROUTE_ADDRESS_HEADER = ['메일 종류 코드', '군 식별 코드', '받는 사람', '사용', '메모'];
const MAIL_ROUTE_HISTORY_HEADER = ['판', '검증합', '적용본', '적용 일시', '적용자'];

function mailRoutingAdminContext_() {
  const context = orgAdminContext_();
  const explicit = context.props.getProperty(MAIL_ROUTE_PROPERTY);
  if (explicit != null && !mailRouteText_(explicit)) throw new Error('메일 설정 파일 연결을 확인해 주세요.');
  const dedicated = explicit || context.props.getProperty('OPS_CONTACTS_SPREADSHEET_ID');
  if (dedicated && dedicated !== context.book.getId()) context.book = SpreadsheetApp.openById(dedicated);
  const writer = context.book.getSheetByName('_알림_관리전환');
  if (writer && writer.getRange(1,1).getValue() === 'CONTACT_ADMIN') {
    throw new Error('군·팀 설정 파일의 새가족 알림 관리 화면에서 변경해 주세요.');
  }
  const members = new Set(context.admins);
  let pageToken;
  do {
    const page = Drive.Permissions.list(context.book.getId(), {
      fields: 'nextPageToken,permissions(type,emailAddress,deleted)', supportsAllDrives: true, pageToken: pageToken
    });
    if (!Array.isArray(page.permissions) || !page.permissions.length || page.permissions.some(function (permission) {
      return !permission.deleted && (permission.type !== 'user' ||
        !members.has(mailRouteText_(permission.emailAddress).toLowerCase()));
    })) {
      throw new Error('메일 설정의 초안과 이력은 관리자 전용 파일에서 관리해 주세요.');
    }
    pageToken = page.nextPageToken;
  } while (pageToken);
  orgVersionCache_ = undefined;
  context.organization = mailRouteOrganization_(readOrgConfiguration_(), Object.keys(ATTENDANCE_APP.legacyTeams));
  return context;
}

function mailRouteDraftRows_(sheet, header) {
  if (!sheet || JSON.stringify(sheet.getRange(1, 1, 1, header.length).getValues()[0]) !== JSON.stringify(header)) {
    throw new Error('메일 설정 탭과 머리글을 확인해 주세요.');
  }
  return sheet.getLastRow() < 2 ? [] : sheet.getRange(2, 1, sheet.getLastRow() - 1, header.length).getValues();
}

function buildMailRouteStateRows_(settings) {
  const rows = [];
  Object.keys(settings.routes).forEach(function (route) {
    Object.entries(settings.routes[route]).forEach(function ([group, entry]) {
      const army = settings.groups.find(function (item) { return item.id === group; });
      rows.push([route, group, entry.state, MAIL_ROUTE_TYPES[route].label, army ? army.label : '전체']);
    });
  });
  return rows;
}

function setupMailRouting() {
  return withOrgPublishLock_(function () {
    const context = mailRoutingAdminContext_();
    const states = ensureOrgSheet_(context, MAIL_ROUTE_STATE_TAB);
    const addresses = ensureOrgSheet_(context, MAIL_ROUTE_DRAFT_TAB);
    const history = ensureOrgSheet_(context, MAIL_ROUTE_ACTIVE_TAB);
    const initial = validateMailRoutes_([], [], context.organization);
    if (!states.getLastRow()) {
      const values = [MAIL_ROUTE_STATE_HEADER].concat(buildMailRouteStateRows_(initial));
      states.getRange(1, 1, values.length, values[0].length).setValues(values);
      states.setFrozenRows(1);
      const rule = SpreadsheetApp.newDataValidation().requireValueInList(MAIL_ROUTE_STATES, true)
        .setAllowInvalid(false).build();
      states.getRange(2, 3, states.getMaxRows() - 1, 1).setDataValidation(rule);
    }
    if (!addresses.getLastRow()) {
      addresses.getRange(1, 1, 1, MAIL_ROUTE_ADDRESS_HEADER.length).setValues([MAIL_ROUTE_ADDRESS_HEADER]);
      addresses.setFrozenRows(1);
      addresses.getRange(2, 4, addresses.getMaxRows() - 1, 1).insertCheckboxes();
    }
    if (!history.getRange(1, 2).getValue() && history.getLastRow() <= 2) {
      history.getRange(1, 1).setValue('현재 판');
      history.getRange(2, 1, 1, MAIL_ROUTE_HISTORY_HEADER.length).setValues([MAIL_ROUTE_HISTORY_HEADER]);
      writeMailRouteVersion_(history, initial);
    } else {
      readMailRouteBook_(context.book, true);
    }
    if (!history.isSheetHidden()) history.hideSheet();
    addresses.activate();
    return '메일 수신 설정과 메일 발송 상태 탭을 확인해 주세요.';
  });
}

function writeMailRouteVersion_(sheet, settings) {
  const json = JSON.stringify(settings);
  if (json.length >= 45000) throw new Error('메일 수신 설정이 너무 큽니다.');
  const digest = mailRouteDigest_(json);
  const version = Utilities.getUuid();
  sheet.getRange(sheet.getLastRow() + 1, 1, 1, MAIL_ROUTE_HISTORY_HEADER.length)
    .setValues([[version, digest, json, new Date(), Session.getActiveUser().getEmail()]]);
  SpreadsheetApp.flush();
  readMailRouteVersion_(sheet, version);
  sheet.getRange(1, 2).setValue(version);
  SpreadsheetApp.flush();
  return version;
}

function mailRoutingDraft_(context) {
  const states = mailRouteDraftRows_(context.book.getSheetByName(MAIL_ROUTE_STATE_TAB), MAIL_ROUTE_STATE_HEADER);
  const addresses = mailRouteDraftRows_(context.book.getSheetByName(MAIL_ROUTE_DRAFT_TAB), MAIL_ROUTE_ADDRESS_HEADER);
  const settings = validateMailRoutes_(states, addresses, context.organization);
  const actual = new Set(states.filter(function (row) { return row[0]; }).map(function (row) {
    return JSON.stringify(row.slice(0, 2).map(mailRouteText_));
  }));
  if (buildMailRouteStateRows_(settings).some(function (row) { return !actual.has(JSON.stringify(row.slice(0, 2))); })) {
    throw new Error('메일 발송 상태에서 빠진 메일이나 군을 먼저 채워 주세요.');
  }
  if (Object.values(settings.routes.COMPLETION_ARMY).some(function (entry) { return entry.state !== '기존 방식'; }) &&
      context.props.getProperty('MAIL_ROUTING_COMPLETION_ORG_VERSION') !== settings.orgVersion) {
    throw new Error('등록 프로젝트의 군 편성을 대조하고 연결한 뒤 군별 수료 메일을 적용해 주세요.');
  }
  return settings;
}

function mailRoutingApproval_(prior, next) {
  const rows = buildMailRouteStateRows_(next).filter(function ([route, group]) {
    const before = prior.routes[route] && prior.routes[route][group];
    return JSON.stringify(before) !== JSON.stringify(next.routes[route][group]);
  });
  const changes = rows.map(function ([route, group, state, name, label]) {
    const before = prior.routes[route] && prior.routes[route][group];
    const after = next.routes[route][group];
    const oldText = before ? before.to.join(', ') || before.state : '없음';
    return name + ' · ' + label + '\n' + oldText + ' → ' + (after.to.join(', ') || state);
  });
  buildMailRouteStateRows_(prior).forEach(function ([route, group, state, name, label]) {
    if (!next.routes[route][group]) changes.push(name + ' · ' + label + '\n' + state + ' → 적용 대상에서 제외');
  });
  return changes.join('\n\n');
}

function previewMailRouting() {
  const first = mailRoutingAdminContext_();
  const prior = readMailRouteBook_(first.book, true);
  const next = mailRoutingDraft_(first);
  const verify = mailRouteDigest_(JSON.stringify(next));
  const changes = mailRoutingApproval_(prior, next);
  const ui = SpreadsheetApp.getUi();
  if (!changes && prior.orgVersion === next.orgVersion) return ui.alert('바뀐 수신자가 없습니다.');
  if (ui.alert('메일 수신 설정 적용', changes || '군 편성 판을 갱신합니다.', ui.ButtonSet.OK_CANCEL) !== ui.Button.OK) return;
  const version = withOrgPublishLock_(function () {
    const current = mailRoutingAdminContext_();
    const draft = mailRoutingDraft_(current);
    if (current.book.getId() !== first.book.getId() ||
        readMailRouteBook_(current.book, true).version !== prior.version ||
        mailRouteDigest_(JSON.stringify(draft)) !== verify) {
      throw new Error('설정이 바뀌었습니다. 다시 미리보기 해 주세요.');
    }
    return writeMailRouteVersion_(current.book.getSheetByName(MAIL_ROUTE_ACTIVE_TAB), draft);
  });
  ui.alert('메일 수신 설정이 적용되었습니다. 판 ' + version);
}

function restoreMailRouting() {
  const ui = SpreadsheetApp.getUi();
  const response = ui.prompt('메일 설정 복원', '복원할 판 번호를 입력해 주세요. 초안으로 돌아갑니다.', ui.ButtonSet.OK_CANCEL);
  if (response.getSelectedButton() !== ui.Button.OK) return;
  withOrgPublishLock_(function () {
    const context = mailRoutingAdminContext_();
    const history = context.book.getSheetByName(MAIL_ROUTE_ACTIVE_TAB);
    if (!history) throw new Error('메일 적용본 탭을 확인해 주세요.');
    const saved = readMailRouteVersion_(history, mailRouteText_(response.getResponseText()));
    checkMailRouteOrganization_(saved, context.organization);
    const states = buildMailRouteStateRows_(saved);
    const addresses = states.flatMap(function ([route, group]) {
      return saved.routes[route][group].to.map(function (address) { return [route, group, address, true, '']; });
    });
    [[MAIL_ROUTE_STATE_TAB, MAIL_ROUTE_STATE_HEADER, states],
      [MAIL_ROUTE_DRAFT_TAB, MAIL_ROUTE_ADDRESS_HEADER, addresses]].forEach(function ([name, header, rows]) {
      const sheet = context.book.getSheetByName(name);
      const oldRows = mailRouteDraftRows_(sheet, header).length;
      for (let index = rows.length; index < oldRows; index++) rows.push(Array(header.length).fill(''));
      if (rows.length) sheet.getRange(2, 1, rows.length, header.length).setValues(rows);
    });
  });
  ui.alert('이전 판을 초안으로 불러왔습니다. 미리보기로 확인한 뒤 적용해 주세요.');
}
