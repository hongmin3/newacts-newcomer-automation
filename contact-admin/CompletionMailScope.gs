const COMPLETION_MAIL_CONNECTION_TAB = '_알림_발송연결';

function completionHasApproval_(settings) {
  return Boolean(settings && (settings.managedCompletion === true ||
    Object.values(settings.routes && settings.routes.COMPLETION_ARMY || {}).some(function (route) {
      return route.state !== '기존 방식';
    })));
}

function completionMailScope_(organization, term, legacyKeys) {
  const groups = (organization ? organization.groups : legacyKeys.map(function (key) {
    return {id:'registration:' + term + ':' + key,key:key,label:key + '군'};
  })).map(function (group) { return {id:group.id,key:group.key,label:group.label}; });
  const detail = {source:organization ? 'organization' : 'legacy',
    sourceVersion:organization ? organization.id : String(term),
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
