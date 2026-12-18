const ONLINE_ROUTING_BOOK = '1zkMyEINpIZdJ4XJq_iYJKoQJ8RlPWIMz9_-cDYb5Wwc';
const ONLINE_LEGACY_RECIPIENT_PROPERTY = 'ONLINE_REGISTRATION_LEGACY_TO';

function onlineRegistrationLegacy_() {
  const value = PropertiesService.getScriptProperties().getProperty(ONLINE_LEGACY_RECIPIENT_PROPERTY);
  return value ? value.split(',').map(mailRouteText_).filter(Boolean) : [];
}

function onlineRegistrationTargets_(target, legacy) {
  if (!target || target.state === '미연결' || target.state === '기존 방식') {
    if (!legacy.length || legacy.some(function (value) { return !normalizeOpsContact_({type:'email'},value); })) {
      throw new Error('온라인 등록의 기존 수신자를 확인해 주세요.');
    }
    return legacy;
  }
  if (target.state === '발송 중지') return [];
  if (target.state !== '적용' || !Array.isArray(target.to) || !target.to.length ||
      target.to.some(function (value) { return normalizeOpsContact_({type:'email'},value) !== value; })) {
    throw new Error('온라인 등록의 승인된 수신자를 확인해 주세요.');
  }
  return target.to;
}

function readOnlineRegistrationRouting_() {
  const book = SpreadsheetApp.openById(ONLINE_ROUTING_BOOK);
  const routing = readMailRouteBook_(book,true);
  const target = routing.routes.ONLINE_REGISTRATION && routing.routes.ONLINE_REGISTRATION[''];
  if (!target) throw new Error('온라인 등록의 발송 상태를 확인해 주세요.');
  const legacy = ['기존 방식','미연결'].includes(target.state) ? onlineRegistrationLegacy_() : [];
  return {routing:routing,recipients:onlineRegistrationTargets_(target,legacy)};
}

function deliverOnlineRegistration_(routing, slot, message) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) throw new Error('온라인 등록 보고 메일을 처리 중입니다.');
  let sent = false;
  try {
    mailRoutingSendOnce_(mailRoutingDelivery_(routing,'ONLINE_REGISTRATION','',slot),function () {
      MailApp.sendEmail(message);
      sent = true;
    });
    return sent;
  } finally { lock.releaseLock(); }
}

// 기존 예약 함수 대신 편집기에서 실행해 읽기와 수신 인원만 확인합니다.
function verifyOnlineRegistrationConnection() {
  const result = readOnlineRegistrationRouting_();
  console.log('온라인 등록 수신자 설정 확인 · ' + result.recipients.length + '명');
  return result.recipients.length;
}
