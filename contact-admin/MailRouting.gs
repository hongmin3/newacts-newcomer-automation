// Keep this reader identical in attendance, education and registration.
const MAIL_ROUTE_PROPERTY = 'MAIL_ROUTING_SPREADSHEET_ID';
const MAIL_ROUTE_ACTIVE_TAB = '_메일_적용본';
const MAIL_ROUTE_DRAFT_TAB = '메일 수신 설정';
const MAIL_ROUTE_STATE_TAB = '메일 발송 상태';
const MAIL_ROUTE_TYPES = Object.freeze({
  EDUCATION_UPDATE: { label: '교육 반영 보고' },
  SMS_LIST: { label: '문자공지 명단' },
  COMPLETION_ADMIN: { label: '수료 보고(전체)' },
  COMPLETION_ARMY: { label: '수료 보고(군별)', army: true },
  REG_MAINTENANCE: { label: '등록 유지관리 결과', limit: 1 },
  SETTLEMENT_ADMIN: { label: '정착률 보고(전체)' },
  SETTLEMENT_ARMY: { label: '정착률 보고(군별)', army: true },
  ONLINE_REGISTRATION: { label: '온라인 등록 명단', unconnected: true }
});
const MAIL_ROUTE_STATES = ['기존 방식', '적용', '발송 중지', '수신자 없음', '미연결'];

function mailRouteText_(value) {
  return String(value == null ? '' : value).trim();
}

function mailRouteGroupId_(group) {
  return mailRouteText_(group.id || group.key);
}

function mailRouteOrganization_(configuration, labels) {
  if (configuration) return configuration;
  return { id: 'legacy', groups: (labels || []).map(function (label) {
    const key = label.endsWith('군') ? label.slice(0, -1) : label;
    return { id: key, key: key, label: label };
  }) };
}

function mailRouteScope_(route, group, groups) {
  const type = Object.prototype.hasOwnProperty.call(MAIL_ROUTE_TYPES, route) && MAIL_ROUTE_TYPES[route];
  if (!type) throw new Error('메일 종류를 확인해 주세요.');
  if (type.army ? !group || !groups.some(function (item) { return item.id === group; }) : Boolean(group)) {
    throw new Error('메일 종류에 맞는 군을 선택해 주세요.');
  }
  return type;
}

function validateMailRoutes_(states, addresses, organization) {
  const groups = organization.groups.map(function (group) {
    return { id: mailRouteGroupId_(group), label: group.label, key: group.key };
  });
  if (!organization.id || groups.some(function (g) { return !g.id; }) ||
      new Set(groups.map(function (g) { return g.id; })).size !== groups.length) {
    throw new Error('메일 설정의 군 편성과 식별 코드를 확인해 주세요.');
  }
  const routes = Object.create(null);
  Object.keys(MAIL_ROUTE_TYPES).forEach(function (route) {
    const type = MAIL_ROUTE_TYPES[route];
    routes[route] = Object.create(null);
    (type.army ? groups.map(function (g) { return g.id; }) : ['']).forEach(function (group) {
      routes[route][group] = { state: type.unconnected ? '미연결' : '기존 방식', to: [] };
    });
  });

  const seen = new Set();
  states.forEach(function (row, index) {
    const [route, group, state] = row.slice(0, 3).map(mailRouteText_);
    if (!route && !group && !state) return;
    const type = mailRouteScope_(route, group, groups);
    const key = JSON.stringify([route, group]);
    if (seen.has(key) || !MAIL_ROUTE_STATES.includes(state) ||
        Boolean(type.unconnected) !== (state === '미연결') ||
        !type.army && state === '수신자 없음') {
      throw new Error('메일 발송 상태 ' + (index + 2) + '행을 확인해 주세요.');
    }
    seen.add(key);
    routes[route][group].state = state;
  });
  addresses.forEach(function (row, index) {
    if (!isOpsContactEnabled_(row[3])) return;
    const [route, group, value] = row.slice(0, 3).map(mailRouteText_);
    const type = mailRouteScope_(route, group, groups);
    const to = normalizeOpsContact_({ type: 'email' }, value);
    const target = routes[route][group];
    if (type.unconnected || !to) throw new Error('메일 수신 설정 ' + (index + 2) + '행을 확인해 주세요.');
    if (!target.to.includes(to)) target.to.push(to);
  });
  Object.keys(routes).forEach(function (route) {
    Object.values(routes[route]).forEach(function (target) {
      if (target.state === '적용' && (!target.to.length ||
          target.to.length > (MAIL_ROUTE_TYPES[route].limit || 50))) {
        throw new Error(MAIL_ROUTE_TYPES[route].label + '의 수신 인원을 확인해 주세요.');
      }
      if (target.state !== '적용') target.to = [];
    });
  });
  return { format: 1, orgVersion: String(organization.id), groups: groups, routes: routes };
}

function mailRouteDigest_(value) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, value, Utilities.Charset.UTF_8)
    .map(function (byte) { return ((byte + 256) % 256).toString(16).padStart(2, '0'); }).join('');
}

function readMailRouteVersion_(sheet, version) {
  const last = sheet.getLastRow();
  const rows = last < 3 ? [] : sheet.getRange(3, 1, last - 2, 3).getValues();
  const matches = rows.filter(function (row) { return String(row[0]) === version; });
  if (matches.length !== 1) throw new Error('메일 적용본의 판을 확인해 주세요.');
  const [, digest, json] = matches[0];
  let settings;
  try { settings = JSON.parse(json); }
  catch (_) { throw new Error('메일 적용본의 형식을 확인해 주세요.'); }
  if (!settings || ![1, 2].includes(settings.format) || !settings.orgVersion ||
      !Array.isArray(settings.groups) || !settings.routes || mailRouteDigest_(json) !== digest) {
    throw new Error('메일 적용본을 다시 적용해 주세요.');
  }
  if (settings.format === 2) validateAppliedOpsContacts_(settings.contacts);
  return Object.assign(settings, { version: version });
}

function readMailRouteBook_(book, required) {
  const sheet = book.getSheetByName(MAIL_ROUTE_ACTIVE_TAB);
  if (!sheet && !required) return null;
  if (!sheet) throw new Error('메일 적용본 탭을 확인해 주세요.');
  const version = mailRouteText_(sheet.getRange(1, 2).getValue());
  if (!version) throw new Error('현재 메일 적용본을 확인해 주세요.');
  return readMailRouteVersion_(sheet, version);
}

function readMailRoutes_() {
  const props = PropertiesService.getScriptProperties();
  const explicit = props.getProperty(MAIL_ROUTE_PROPERTY);
  const activated = props.getProperty('MAIL_ROUTING_ACTIVE_SOURCE');
  const fallback = props.getProperty('OPS_CONTACTS_SPREADSHEET_ID') || props.getProperty('ORG_SETTINGS_SPREADSHEET_ID');
  if (explicit == null && !activated && !fallback) return null;
  if (explicit != null && !mailRouteText_(explicit)) throw new Error('메일 설정 파일 연결을 확인해 주세요.');
  const id = explicit == null ? activated || fallback : explicit;
  let book;
  try { book = SpreadsheetApp.openById(id); }
  catch (_) { throw new Error('메일 설정 파일을 열 수 없습니다.'); }
  const settings = readMailRouteBook_(book, explicit != null || Boolean(activated));
  if (settings && activated !== id) props.setProperty('MAIL_ROUTING_ACTIVE_SOURCE', id);
  return settings;
}

let runtimeMailRoutes_;
function readRuntimeMailRoutes_() {
  if (runtimeMailRoutes_ === undefined) runtimeMailRoutes_ = readMailRoutes_();
  return runtimeMailRoutes_;
}

function checkMailRouteOrganization_(settings, organization) {
  if (settings && settings.orgVersion !== String(organization && organization.id || 'legacy')) {
    throw new Error('군 편성이 바뀌었습니다. 메일 수신 설정을 다시 적용해 주세요.');
  }
}

function resolveMailRecipients_(settings, route, group, existing) {
  if (!settings) return existing;
  mailRouteScope_(route, group, settings.groups);
  const target = settings.routes[route] && settings.routes[route][group];
  if (!target) throw new Error('메일 적용본의 발송 상태를 확인해 주세요.');
  if (target.state === '기존 방식' || target.state === '미연결') return existing;
  if (target.state === '수신자 없음' || target.state === '발송 중지') return [];
  if (target.state !== '적용' || !Array.isArray(target.to) || !target.to.length) {
    throw new Error('메일 적용본의 수신자를 확인해 주세요.');
  }
  return target.to.slice();
}

function mailRoutingDelivery_(settings, route, scope, slot) {
  if (!settings || !settings.version || !slot) return null;
  return { key: mailRouteDigest_(JSON.stringify([route, scope, slot])), version: settings.version };
}

function mailRoutingSendOnce_(delivery, send) {
  if (!delivery) return send();
  // The trigger and manual entry points hold their existing script lock.
  const properties = PropertiesService.getScriptProperties();
  const key = 'MAIL_DELIVERY_' + delivery.key;
  const prior = properties.getProperty(key);
  if (prior && prior.startsWith('SENT:')) return;
  if (prior) throw new Error('이전 메일 전달 결과를 먼저 확인해 주세요.');
  properties.setProperty(key, 'SENDING:' + delivery.version);
  send();
  properties.setProperty(key, 'SENT:' + delivery.version);
}
