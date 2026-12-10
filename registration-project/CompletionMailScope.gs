const COMPLETION_MAIL_CONNECTION_TAB = '_알림_발송연결';

function completionHasApproval_(settings) {
  return Boolean(settings && (settings.managedCompletion === true ||
    Object.values(settings.routes && settings.routes.COMPLETION_ARMY || {}).some(function (route) {
      return route.state !== '기존 방식';
    })));
}

function completionMailSourceVersion_(organization, history, approvedVersion) {
  if (!approvedVersion || approvedVersion === organization.id) return organization.id;
  const index = (history || []).findIndex(function (item) { return item.id === organization.id; });
  const shape = completionMailOrganizationShape_(organization);
  for (let previous = index - 1; previous >= 0; previous--) {
    const item = history[previous];
    if (completionMailOrganizationShape_(item) !== shape) break;
    if (item.id === approvedVersion) return approvedVersion;
  }
  return organization.id;
}

function completionMailOrganizationShape_(organization) {
  return JSON.stringify([organization.term, organization.groups.map(function (group) {
    return Object.keys(group).filter(function (key) { return key !== 'teamServices'; }).sort()
      .map(function (key) { return [key, group[key]]; });
  })]);
}

function completionMailScope_(organization, term, legacyKeys, history, approvedVersion) {
  const groups = (organization ? organization.groups : legacyKeys.map(function (key) {
    return {id:'registration:' + term + ':' + key,key:key,label:key + '군'};
  })).map(function (group) { return {id:group.id,key:group.key,label:group.label}; });
  const detail = {source:organization ? 'organization' : 'legacy',
    sourceVersion:organization ? completionMailSourceVersion_(organization, history, approvedVersion) : String(term),
    term:organization ? organization.term : term,groups:groups};
  return Object.assign(detail,{version:mailRouteDigest_(JSON.stringify(detail))});
}

function isCompletionMailScope_(scope) {
  if (!scope || !['organization','legacy'].includes(scope.source) ||
      typeof scope.sourceVersion !== 'string' || !scope.sourceVersion || !Number.isInteger(scope.term) ||
      !Array.isArray(scope.groups) || !scope.groups.length ||
      scope.groups.some(function (group) {
        return !group || ![group.id,group.label,group.key].every(function (item) {
          return typeof item === 'string' && item && mailRouteText_(item) === item;
        });
      }) || new Set(scope.groups.map(function (group) { return group.id; })).size !== scope.groups.length ||
      new Set(scope.groups.map(function (group) { return group.key; })).size !== scope.groups.length) return false;
  const detail = {source:scope.source,sourceVersion:scope.sourceVersion,term:scope.term,groups:scope.groups};
  return mailRouteDigest_(JSON.stringify(detail)) === scope.version;
}

function registrationCompletionScope_(organization, approvedVersion) {
  const year = Number(REGISTRATION_AUTOMATION.visitorStartDate.slice(0,4));
  const now = Date.now();
  const history = organization && approvedVersion && approvedVersion !== organization.id
    ? readOrgVersions_().filter(function (version) { return new Date(version.effectiveAt).getTime() <= now; })
    : [];
  const scope = completionMailScope_(organization,year,REGISTRATION_AUTOMATION.groups,history,approvedVersion);
  if (!isCompletionMailScope_(scope)) throw new Error('등록 수료 보고의 군 편성을 확인해 주세요.');
  return scope;
}

function readRegistrationMailPreview_() {
  if (typeof readMailRouteBook_ !== 'function') return null;
  const properties = PropertiesService.getScriptProperties();
  const explicit = properties.getProperty(MAIL_ROUTE_PROPERTY);
  const activated = properties.getProperty('MAIL_ROUTING_ACTIVE_SOURCE');
  const fallback = properties.getProperty('OPS_CONTACTS_SPREADSHEET_ID') || properties.getProperty('ORG_SETTINGS_SPREADSHEET_ID');
  if (explicit != null && !mailRouteText_(explicit)) throw new Error('메일 설정 파일 연결을 확인해 주세요.');
  const id = explicit == null ? activated || fallback : explicit;
  return id ? readMailRouteBook_(SpreadsheetApp.openById(id), explicit != null || Boolean(activated)) : null;
}

function writeRegistrationCompletionScope_() {
  const id = PropertiesService.getScriptProperties().getProperty('OPS_CONTACTS_SPREADSHEET_ID');
  if (!id) throw new Error('운영 연락처 설정 파일 연결을 확인해 주세요.');
  const registration = SpreadsheetApp.getActiveSpreadsheet();
  if (!registration || registration.getId() !== REGISTRATION_AUTOMATION.registrationSpreadsheetId) {
    throw new Error('현재 등록 운영 파일을 확인해 주세요.');
  }
  const sheet = SpreadsheetApp.openById(id).getSheetByName(COMPLETION_MAIL_CONNECTION_TAB);
  if (!sheet || sheet.getRange('A3').getValue() !== 'COMPLETION_ARMY') {
    throw new Error('수료 보고 연결 탭을 확인해 주세요.');
  }
  const scope = registrationCompletionScope_(readRegistrationOrg_());
  const cell = sheet.getRange('B3');
  const source = JSON.stringify(scope);
  if (cell.getValue() !== source) {
    cell.setValue(source);
    SpreadsheetApp.flush();
    if (cell.getValue() !== source) throw new Error('수료 보고 범위를 다시 읽지 못했습니다.');
  }
  return scope;
}

// 편집기에서 발송 연결 탭의 보고 범위를 갱신합니다. 명단·주소를 읽거나 메일을 보내지 않습니다.
function verifyRegistrationCompletionConnection() {
  return withRegistrationLock_(function () {
    const scope = writeRegistrationCompletionScope_();
    console.log('수료 연결 확인 · ' + scope.term + '년 · ' + scope.groups.length + '개 군 · ' + scope.source);
    return scope.groups.length;
  });
}
