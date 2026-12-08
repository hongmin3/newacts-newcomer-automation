const CONTACT_ADMIN_WHOLE_ROUTES = ['EDUCATION_UPDATE', 'SMS_LIST', 'COMPLETION_ADMIN', 'REG_MAINTENANCE'];
const CONTACT_ADMIN_ORG_HISTORY = '_군팀_적용이력';
const CONTACT_ADMIN_COMMON_RECIPIENTS = {
  EDUCATION_UPDATE:'educationAdmins', SMS_LIST:'educationAdmins',
  COMPLETION_ADMIN:'registrationAdmins', REG_MAINTENANCE:'testRecipient'
};

function onOpen() {
  SpreadsheetApp.getUi().createMenu('새가족 알림 관리')
    .addItem('수신자·문자번호 관리', 'openContactAdmin').addToUi();
}

function openContactAdmin() {
  contactAdminContext_();
  SpreadsheetApp.getUi().showModalDialog(
    HtmlService.createHtmlOutputFromFile('ContactAdminDialog').setWidth(840).setHeight(680),
    '새가족 알림 관리'
  );
}

function contactAdminContext_() {
  const book = SpreadsheetApp.getActiveSpreadsheet();
  const actor = mailRouteText_(Session.getActiveUser().getEmail()).toLowerCase();
  const owner = book && book.getOwner();
  if (!owner || !actor || actor !== mailRouteText_(owner.getEmail()).toLowerCase()) {
    throw new Error('설정 파일 소유자만 알림을 관리할 수 있습니다.');
  }
  const access = Drive.Permissions.list(book.getId(), {fields: 'nextPageToken,permissions(type,role,deleted)'});
  if (!Array.isArray(access.permissions) || access.nextPageToken || access.permissions.filter(function (entry) {
    return !entry.deleted;
  }).length !== 1 || !access.permissions.some(function (entry) {
    return !entry.deleted && entry.type === 'user' && entry.role === 'owner';
  })) {
    throw new Error('관리 화면을 사용하려면 파일 공유 범위를 소유자 전용으로 확인해 주세요.');
  }
  const writer = book.getSheetByName('_알림_관리전환');
  if (!writer || writer.getRange(1,1).getValue() !== 'CONTACT_ADMIN') {
    throw new Error('운영 발송기의 관리 화면 전환을 아직 확인하지 않았습니다.');
  }
  const current = readMailRouteBook_(book, true);
  const org = contactAdminOrganization_(book);
  const props = PropertiesService.getScriptProperties();
  const ids = org.groups.map(function (group) { return group.id; });
  const arm = book.getId() === props.getProperty('CONTACT_ADMIN_COMPLETION_VERIFIED_BOOK') &&
    ids.every(Boolean) && new Set(ids).size === ids.length;
  const contacts = current.contacts || contactAdminLegacyContacts_(book);
  return {book:book, actor:actor, current:current, org:org, arm:arm, contacts:contacts};
}

function contactAdminOrganization_(book) {
  const history = book.getSheetByName(CONTACT_ADMIN_ORG_HISTORY);
  if (!history || history.getLastRow() < 2) throw new Error('활성 군 편성을 확인해 주세요.');
  const rows = history.getRange(2, 1, history.getLastRow() - 1, 4).getValues();
  const now = Date.now();
  let active;
  const versions = new Set();
  rows.forEach(function ([id, applied, term, source]) {
    if (!id && !applied && !term && !source) return;
    const time = new Date(applied).getTime();
    let org;
    try { org = JSON.parse(source); } catch (_) { throw new Error('군 편성 이력을 확인해 주세요.'); }
    if (!id || versions.has(String(id)) || !Number.isFinite(time) || !org ||
        org.id !== String(id) || org.term !== Number(term) || !Array.isArray(org.groups) ||
        !org.groups.length || org.groups.some(function (group) { return !group.key || !group.label; })) {
      throw new Error('군 편성 이력의 판과 군 식별 코드를 확인해 주세요.');
    }
    versions.add(String(id));
    if (time <= now) active = org;
  });
  if (!active) throw new Error('적용 중인 군 편성이 없습니다.');
  const keys = active.groups.map(function (group) { return group.key; });
  const ids = active.groups.map(function (group) { return group.id; }).filter(Boolean);
  if (new Set(keys).size !== keys.length || new Set(ids).size !== ids.length ||
      active.groups.some(function (group) {
        return typeof group.key !== 'string' || !group.key.trim() || typeof group.label !== 'string' ||
          !group.label.trim() || group.id && (typeof group.id !== 'string' || group.id.trim() !== group.id);
      })) throw new Error('활성 군의 이름과 식별 코드가 비어 있거나 중복되는지 확인해 주세요.');
  return active;
}

function contactAdminValues_(values) {
  return (Array.isArray(values) ? values : String(values == null ? '' : values).split(/[\n,]+/))
    .map(mailRouteText_).filter(Boolean);
}

function contactAdminContacts_(input) {
  const settings = {};
  OPS_CONTACT_KINDS.forEach(function (kind) {
    const rows = contactAdminValues_(input[kind.key]);
    const normalized = rows.map(function (value) { return normalizeOpsContact_(kind, value); });
    const unique = [...new Set(normalized)];
    if (normalized.includes('') || rows.length > 50 ||
        (kind.key === 'testRecipient' ? rows.length !== 1 : kind.type === 'email' && !rows.length)) {
      throw new Error(kind.label + '의 개수와 형식을 확인해 주세요.');
    }
    settings[kind.key] = unique;
  });
  return settings;
}

function contactAdminLegacyContacts_(book) {
  const sheet = book.getSheetByName(OPS_CONTACTS_TAB);
  const width = OPS_CONTACTS_HEADER.length;
  if (!sheet) throw new Error('이전 운영 연락처 탭을 확인해 주세요.');
  const rows = sheet.getRange(1, 1, sheet.getLastRow(), width).getValues();
  if (JSON.stringify(rows.shift()) !== JSON.stringify(OPS_CONTACTS_HEADER)) {
    throw new Error('이전 운영 연락처 탭의 머리글을 확인해 주세요.');
  }
  const base = Object.fromEntries(OPS_CONTACT_KINDS.map(function (kind) { return [kind.key, []]; }));
  rows.forEach(function ([label, value, enabled]) {
    if (!isOpsContactEnabled_(enabled) || !mailRouteText_(value)) return;
    const kind = OPS_CONTACT_KINDS.find(function (entry) { return entry.label === mailRouteText_(label); });
    if (!kind) throw new Error('이전 운영 연락처의 항목을 확인해 주세요.');
    base[kind.key].push(value);
  });
  if (!base.executivePhones.length) throw new Error('기존 발송기가 사용하는 문자 임원 번호를 이관 전에 확인해 주세요.');
  return contactAdminContacts_(base);
}

function contactAdminYearPlan_(prior, org) {
  const old = new Map(prior.groups.filter(function (group) { return group.id; }).map(function (group) { return [group.id, group]; }));
  const current = new Set(org.groups.filter(function (group) { return group.id; }).map(function (group) { return group.id; }));
  return {
    carried:org.groups.filter(function (group) { return old.has(group.id); }).map(function (group) {
      const before = old.get(group.id);
      return {id:group.id, label:group.label, previousLabel:before.label};
    }),
    added:org.groups.filter(function (group) { return !old.has(group.id); }).map(function (group) {
      return {id:group.id, label:group.label};
    }),
    retired:prior.groups.filter(function (group) { return !current.has(group.id); }).map(function (group) {
      return {id:group.id, label:group.label};
    })
  };
}

function contactAdminProposal_(prior, org, input, arm) {
  if (!input || !Array.isArray(input.editors) || input.editors.length > 100 ||
      input.editors.some(function (row) { return !row || typeof row !== 'object'; })) {
    throw new Error('메일 설정 초안을 확인해 주세요.');
  }
  const next = JSON.parse(JSON.stringify(prior));
  delete next.version;
  next.format = 2;
  next.contacts = contactAdminContacts_(input.contacts || {});
  next.notes = Object.assign({}, next.notes);
  OPS_CONTACT_KINDS.forEach(function (kind) {
    next.notes[kind.key] = mailRouteText_(input.notes && input.notes[kind.key]).slice(0, 200);
  });
  const yearChanged = prior.orgVersion !== org.id;
  if (!yearChanged) next.term = org.term;
  const editArmy = input.editors.some(function (row) { return mailRouteText_(row.key) === 'COMPLETION_ARMY'; });
  if (editArmy && !arm) throw new Error('등록 발송기의 활성 군 편성 연결을 먼저 확인해 주세요.');
  if (editArmy && yearChanged) {
    if (input.confirmYear !== true) throw new Error('새 회기 군과 이전 수신처를 확인해 주세요.');
    if (Object.values(prior.routes.SETTLEMENT_ARMY || {}).some(function (route) { return route.state !== '기존 방식'; })) {
      throw new Error('정착률 발송기의 회기 전환을 먼저 확인해 주세요.');
    }
    const base = validateMailRoutes_([], [], org);
    next.orgVersion = org.id;
    next.term = org.term;
    next.groups = base.groups;
    next.routes.COMPLETION_ARMY = base.routes.COMPLETION_ARMY;
    next.routes.SETTLEMENT_ARMY = base.routes.SETTLEMENT_ARMY;
  }
  const seen = new Set();
  input.editors.forEach(function (row) {
    const key = mailRouteText_(row.key);
    const group = mailRouteText_(row.group);
    const state = mailRouteText_(row.state);
    if (!CONTACT_ADMIN_WHOLE_ROUTES.includes(key) && !(arm && key === 'COMPLETION_ARMY')) {
      throw new Error('아직 연결되지 않은 메일은 변경할 수 없습니다.');
    }
    const scope = mailRouteScope_(key, group, next.groups);
    const id = JSON.stringify([key, group]);
    if (seen.has(id) || !['기존 방식','적용','발송 중지','수신자 없음'].includes(state) ||
        !scope.army && state === '수신자 없음') throw new Error('메일 상태를 확인해 주세요.');
    if (scope.army && state === '기존 방식') {
      throw new Error('새 회기와 군별 메일은 수신자나 수신하지 않을 상태를 확인해 주세요.');
    }
    seen.add(id);
    const rows = state === '적용' ? contactAdminValues_(row.values) : [];
    const addresses = rows.map(function (value) { return normalizeOpsContact_({type:'email'},value); });
    if (addresses.includes('') || state === '적용' && (!rows.length || rows.length > (scope.limit || 50))) {
      throw new Error(scope.label + '의 주소 또는 인원을 확인해 주세요.');
    }
    next.routes[key][group] = {state:state, to:[...new Set(addresses)], note:mailRouteText_(row.note).slice(0,200)};
  });
  if (editArmy && yearChanged && next.groups.some(function (group) {
    return !seen.has(JSON.stringify(['COMPLETION_ARMY',group.id]));
  })) throw new Error('새 회기의 모든 군에 대한 수신처 상태를 확인해 주세요.');
  if (editArmy) next.managedCompletion = true;
  return next;
}

function contactAdminLoad() {
  return contactAdminView_(contactAdminContext_());
}

function contactAdminView_(context) {
  const current = context.current;
  const year = contactAdminYearPlan_(current, context.org);
  const draft = contactAdminNextYear_(context);
  const editors = [];
  Object.keys(MAIL_ROUTE_TYPES).forEach(function (key) {
    const type = MAIL_ROUTE_TYPES[key];
    const connected = CONTACT_ADMIN_WHOLE_ROUTES.includes(key) || context.arm && key === 'COMPLETION_ARMY';
    (type.army ? context.org.groups : [{id:'',label:'전체'}]).forEach(function (group) {
      const existing = current.routes[key] && current.routes[key][group.id];
      const useOld = existing && (!type.army || existing.state !== '기존 방식');
      const suggested = type.army ? '수신자 없음' : '기존 방식';
      editors.push({key:key, group:group.id, label:type.label, scope:group.label, connected:connected,
        state:useOld ? existing.state : suggested, values:useOld ? existing.to.join('\n') : '',
        note:useOld && existing.note || ''});
    });
  });
  return {version:current.version, orgVersion:context.org.id, term:context.org.term,
    priorOrgVersion:current.orgVersion, priorTerm:current.term || (current.orgVersion === context.org.id ? context.org.term : null),
    year:year,
    editors:editors, contacts:context.contacts, hasExecutivePhones:context.contacts.executivePhones.length > 0,
    notes:current.notes || {},
    nextYear:draft ? {term:draft.term, comparison:draft.comparison, revision:mailRouteDigest_(JSON.stringify(draft))} : null,
    archived:contactAdminHistory_(context), prepared:contactAdminPrepared_(context)};
}

function contactAdminHistory_(context) {
  const sheet = context.book.getSheetByName(MAIL_ROUTE_ACTIVE_TAB);
  const last = sheet.getLastRow();
  if (last < 3) return [];
  const rows = sheet.getRange(3,1,last-2,4).getValues();
  const archived = [];
  const visited = new Set([context.current.version]);
  let version = context.current.previousVersion;
  while (version && archived.length < 12) {
    const matching = rows.filter(function (row) { return row[0] === version; });
    if (matching.length !== 1 || visited.has(version) ||
        mailRouteDigest_(String(matching[0][2])) !== matching[0][1]) {
      throw new Error('이전 적용판의 이력을 확인해 주세요.');
    }
    visited.add(version);
    const row = matching[0];
    const settings = JSON.parse(row[2]);
    if (settings.format !== 2) break;
    archived.push({version:version,at:String(row[3] || '')});
    version = settings.previousVersion;
  }
  return archived;
}

function contactAdminReadArchive_(context, version) {
  if (!contactAdminHistory_(context).some(function (row) { return row.version === version; })) {
    throw new Error('적용 이력에서 복원할 판을 선택해 주세요.');
  }
  return readMailRouteVersion_(context.book.getSheetByName(MAIL_ROUTE_ACTIVE_TAB),version);
}

function contactAdminRestoreDraft(version) {
  const context = contactAdminContext_();
  const archived = contactAdminReadArchive_(context,mailRouteText_(version));
  const view = contactAdminView_(context);
  view.contacts = archived.contacts;
  view.notes = archived.notes || {};
  view.editors = view.editors.map(function (entry) {
    if (!entry.connected || entry.group && archived.orgVersion !== view.orgVersion) return entry;
    const prior = archived.routes[entry.key] && archived.routes[entry.key][entry.group];
    if (entry.group && (!prior || prior.state === '기존 방식')) return entry;
    const changed = prior && (prior.state !== entry.state || prior.to.join('\n') !== entry.values ||
      (prior.note || '') !== entry.note);
    return prior ? Object.assign({},entry,{state:prior.state,values:prior.to.join('\n'),note:prior.note || '',
      restoredGroup:Boolean(entry.group && changed)}) : entry;
  });
  view.restored = archived.version;
  return view;
}

function contactAdminNextYear_(context) {
  const sheet = context.book.getSheetByName('군·팀 설정');
  if (!sheet || sheet.getLastRow() < 8) return null;
  const term = Number(sheet.getRange(2,2).getValue());
  if (!Number.isInteger(term) || term <= context.org.term) return null;
  const groups = sheet.getRange(8,1,sheet.getLastRow()-7,11).getValues()
    .filter(function (row) { return row[0] && row[1] && isOpsContactEnabled_(row[4]); })
    .map(function (row) { return {id:mailRouteText_(row[10]) || null,
      key:mailRouteText_(row[0]), label:mailRouteText_(row[1])}; });
  const ids = groups.map(function (group) { return group.id; }).filter(Boolean);
  if (!groups.length || new Set(ids).size !== ids.length ||
      new Set(groups.map(function (group) { return group.key; })).size !== groups.length) return null;
  const comparison = contactAdminYearPlan_(context.org,{groups:groups});
  return {term:term, groups:groups, comparison:comparison};
}

function contactAdminArmySource_(settings) {
  return mailRouteDigest_(JSON.stringify([settings.orgVersion, settings.managedCompletion === true,
    settings.routes.COMPLETION_ARMY]));
}

function contactAdminPrepared_(context) {
  if (context.current.orgVersion === context.org.id) return null;
  const sheet = context.book.getSheetByName('_알림_회기초안');
  if (!sheet || sheet.getLastRow() < 2) return null;
  const first = Math.max(2,sheet.getLastRow()-19);
  const rows = sheet.getRange(first,1,sheet.getLastRow()-first+1,5).getValues().reverse();
  const row = rows.find(function (item) { return Number(item[0]) === context.org.term; });
  if (!row) return null;
  if (mailRouteDigest_(String(row[4])) !== row[3]) throw new Error('회기 준비 초안의 확인합을 대조해 주세요.');
  const draft = JSON.parse(row[4]);
  const currentIds = new Set(context.org.groups.map(function (group) { return group.id; }));
  if (!context.arm || draft.armySource !== contactAdminArmySource_(context.current)) return {valid:false,term:draft.term};
  const candidates = draft.candidates.filter(function (entry) {
    return currentIds.has(entry.id) && entry.candidate && entry.candidate.state === '적용';
  });
  return {valid:true,term:draft.term,candidates:candidates};
}

function contactAdminPrepareNextYear(version, orgVersion, revision) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) throw new Error('다른 설정을 적용 중입니다.');
  try {
    const context = contactAdminContext_();
    if (version !== context.current.version || orgVersion !== context.org.id) {
      throw new Error('현재 판이 바뀌었습니다. 화면을 다시 불러와 주세요.');
    }
    const draft = contactAdminNextYear_(context);
    if (!draft || revision !== mailRouteDigest_(JSON.stringify(draft))) {
      throw new Error('다음 회기 편성 초안이 바뀌었습니다. 화면을 다시 불러와 주세요.');
    }
    const armyRoutes = context.current.routes.COMPLETION_ARMY || {};
    const candidates = draft.comparison.carried.map(function (army) {
      return {id:army.id, candidate:armyRoutes[army.id] || null};
    });
    const saved = JSON.stringify({term:draft.term,base:version,armySource:contactAdminArmySource_(context.current),
      comparison:draft.comparison,candidates:candidates});
    if (saved.length > 45000) throw new Error('회기 준비 초안이 너무 큽니다.');
    const name = '_알림_회기초안';
    const sheet = context.book.getSheetByName(name) || context.book.insertSheet(name);
    if (!sheet.getLastRow()) sheet.appendRow(['회기','원본 판','저장 시각','확인합','준비 초안']);
    const digest = mailRouteDigest_(saved);
    sheet.appendRow([draft.term,version,new Date(),digest,saved]);
    SpreadsheetApp.flush();
    if (sheet.getRange(sheet.getLastRow(),4).getValue() !== digest) throw new Error('회기 초안 저장을 확인해 주세요.');
    if (!sheet.isSheetHidden()) sheet.hideSheet();
    return {term:draft.term};
  } finally { lock.releaseLock(); }
}

function contactAdminCheck_(context, input) {
  if (!input || input.version !== context.current.version || input.orgVersion !== context.org.id) {
    throw new Error('현재 적용판이나 군 편성이 바뀌었습니다. 화면을 다시 불러와 주세요.');
  }
  const next = contactAdminProposal_(context.current, context.org, input, context.arm);
  if (context.contacts.executivePhones.length && !next.contacts.executivePhones.length &&
      input.confirmNoPhones !== true) {
    throw new Error('문자공지 임원 번호를 모두 빼려면 확인란을 선택해 주세요.');
  }
  const restored = input.restored && contactAdminReadArchive_(context,mailRouteText_(input.restored));
  const test = next.contacts.testRecipient[0];
  if (test !== context.actor && test !== context.contacts.testRecipient[0]) {
    if (!restored || restored.format !== 2 || restored.contacts.testRecipient[0] !== test) {
      throw new Error('시험 수신자는 현재 승인된 주소, 검증된 이전 판 또는 파일 소유자의 주소로 설정해 주세요.');
    }
  }
  const text = JSON.stringify(next);
  if (text.length > 45000) throw new Error('저장할 수신처 설정이 너무 큽니다.');
  const digest = mailRouteDigest_(JSON.stringify([context.actor,context.book.getId(),
    context.current.version,context.org.id,context.contacts,input.restored || '',text]));
  return {next:next, digest:digest};
}

function contactAdminEffective_(settings, contacts, key, group) {
  const route = settings.routes[key] && settings.routes[key][group];
  if (!route) return ['없음'];
  if (route.state === '적용') return route.to;
  const common = !group && CONTACT_ADMIN_COMMON_RECIPIENTS[key];
  return route.state === '기존 방식' && common ? contacts[common].slice() : [];
}

function contactAdminRouteStatus_(route, key, group) {
  if (!route) return '수신처 없음';
  const common = !group && route.state === '기존 방식' && CONTACT_ADMIN_COMMON_RECIPIENTS[key];
  if (!common) return route.state;
  const kind = OPS_CONTACT_KINDS.find(function (entry) { return entry.key === common; });
  return route.state + ' · ' + kind.label + ' 사용';
}

function contactAdminPreview(input) {
  const context = contactAdminContext_();
  const checked = contactAdminCheck_(context, input);
  const changes = [];
  const annual = context.current.orgVersion !== checked.next.orgVersion;
  OPS_CONTACT_KINDS.forEach(function (kind) {
    const previousNote = context.current.notes && context.current.notes[kind.key] || '';
    const nextNote = checked.next.notes[kind.key];
    const previous = context.contacts[kind.key];
    const next = checked.next.contacts[kind.key];
    if (JSON.stringify(previous) !== JSON.stringify(next) || previousNote !== nextNote) {
      changes.push({label:kind.label,before:previous,noteBefore:previousNote,after:next,noteAfter:nextNote});
    }
  });
  input.editors.forEach(function (row) {
    const key = mailRouteText_(row.key);
    const id = mailRouteText_(row.group);
    const previous = context.current.routes[key] && context.current.routes[key][id];
    const next = checked.next.routes[key][id];
    const before = contactAdminEffective_(context.current,context.contacts,key,id);
    const after = contactAdminEffective_(checked.next,checked.next.contacts,key,id);
    if (annual && id || !previous || previous.state !== next.state || JSON.stringify(before) !== JSON.stringify(after) ||
        (previous.note || '') !== next.note) {
      const group = context.org.groups.find(function (item) { return item.id === id; });
      if (annual && id && previous && context.current.managedCompletion) before.unshift('새 회기 승인 대기');
      changes.push({label:MAIL_ROUTE_TYPES[key].label + (group ? ' · ' + group.label : ''),
        before:before,beforeState:contactAdminRouteStatus_(previous,key,id),noteBefore:previous && previous.note || '',
        after:after,afterState:contactAdminRouteStatus_(next,key,id),noteAfter:next.note});
    }
  });
  if (!context.current.contacts) changes.push({label:'운영 연락처 이관',before:['기존 탭'],after:['현재 연락처를 적용판에 보관']});
  if (annual) {
    contactAdminYearPlan_(context.current,context.org).retired.forEach(function (group) {
      changes.push({label:'종료 군 · '+group.label,
        before:contactAdminEffective_(context.current,context.contacts,'COMPLETION_ARMY',group.id),
        beforeState:contactAdminRouteStatus_(context.current.routes.COMPLETION_ARMY[group.id],'COMPLETION_ARMY',group.id),
        after:['새 회기의 수신처에서 제외']});
    });
    changes.push({label:'군 편성 판',before:[String(context.current.term || '이전 편성')],after:[String(context.org.term)]});
  }
  const token = Utilities.getUuid();
  CacheService.getUserCache().put('contact-admin:'+token,checked.digest,600);
  return {token:token, changes:changes};
}

function contactAdminApply(input, token) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) throw new Error('다른 설정을 적용 중입니다. 다시 시도해 주세요.');
  try {
    const context = contactAdminContext_();
    const checked = contactAdminCheck_(context, input);
    const cache = CacheService.getUserCache();
    const key = 'contact-admin:'+mailRouteText_(token);
    if (cache.get(key) !== checked.digest) throw new Error('미리보기의 확인 시간이 지났거나 내용이 바뀌었습니다.');
    const version = Utilities.getUuid();
    const history = context.book.getSheetByName(MAIL_ROUTE_ACTIVE_TAB);
    let previousVersion = context.current.version;
    if (context.current.format === 1) {
      const baseline = Object.assign({},context.current,{format:2,contacts:context.contacts});
      delete baseline.version;
      const source = JSON.stringify(baseline);
      if (source.length > 45000) throw new Error('이관 전 연락처가 너무 많습니다.');
      const archivedVersion = Utilities.getUuid();
      history.appendRow([archivedVersion,mailRouteDigest_(source),source,new Date(),context.actor]);
      SpreadsheetApp.flush();
      readMailRouteVersion_(history,archivedVersion);
      previousVersion = archivedVersion;
    }
    const source = JSON.stringify(Object.assign({},checked.next,{previousVersion:previousVersion}));
    if (source.length > 45000) throw new Error('저장할 수신처 설정이 너무 큽니다.');
    history.appendRow([version,mailRouteDigest_(source),source,new Date(),context.actor]);
    SpreadsheetApp.flush();
    const archived = readMailRouteVersion_(history, version);
    if (archived.version !== version) throw new Error('적용판 저장 결과를 확인해 주세요.');
    if (mailRouteText_(history.getRange(1,2).getValue()) !== context.current.version) {
      throw new Error('다른 적용판으로 바뀌었습니다. 화면을 다시 불러와 주세요.');
    }
    history.getRange(1,2).setValue(version);
    SpreadsheetApp.flush();
    if (readMailRouteBook_(context.book, true).version !== version) {
      throw new Error('현재 적용판을 다시 확인해 주세요.');
    }
    cache.remove(key);
    return {version:version};
  } finally {
    lock.releaseLock();
  }
}
