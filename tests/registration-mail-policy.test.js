// Validates: REQ-MAIL-002
// TEST-MAIL-003: 등록 유지관리 결과 메일은 문제가 있을 때만 보낸다. 테스트 실행은 항상 보낸다.
const assert = require('node:assert/strict');
const {load} = require('./helpers/fake-sheets');

function run(state, options) {
  const h = load('registration-project/등록새가족-군현황 자동 배치.gs');
  const c = h.context;
  c.registrationMailSnapshot_ = () => null;
  c.registrationContacts_ = () => ({admins: ['admin@example.org'], testRecipient: 'test@example.org', details: null});
  c.writeRegistrationLog_ = () => {};
  c.createDetailedRegistrationMaintenanceText_ = () => 'text';
  c.createDetailedRegistrationMaintenanceHtml_ = () => '<p>html</p>';
  c.reconcileRegistrationWithLatestAttendance_ = () => ({changes: [{name: 'x'}], review: state.reconcileReview || []});
  c.updateNewFamilyStatus_ = () => ({
    attention: state.attention || [], review: [],
    verification: {matched: state.matched !== false}
  });
  c.syncRegisteredToVisited_ = () => {
    if (state.visitorError) throw new Error('visitor sheet missing');
    return {added: 1, updated: 1, addedDetails: [], updatedDetails: [], review: []};
  };
  let result, error;
  try {
    result = c.runRegistrationMaintenance_(Object.assign({dryRun: false, sendEmail: true, label: '정기 실행'}, options));
  } catch (e) { error = e; }
  return {sent: h.sent, result, error};
}

// 문제 없음: 자동 수정·방문 반영만 있으면 보내지 않는다.
let r = run({});
assert.equal(r.sent.length, 0, '성공한 정기 실행은 결과 메일을 보내지 않는다');
assert.equal(r.result.hasProblem, false);

// 군을 정해 줄 스스로 등록자만 있는 주에도 보낸다(REQ-REG-003).
r = run({attention: [{kind: '스스로', name: 'x'}]});
assert.equal(r.sent.length, 1);
assert.equal(r.result.hasProblem, true);
assert.match(r.sent[0].subject, /스스로\/미배정 1명 · 검토 0건/);

// 검토 필요가 있으면 보낸다.
r = run({reconcileReview: [{reason: '이름 다름'}]});
assert.equal(r.sent.length, 1);
assert.equal(r.sent[0].to, 'test@example.org');
assert.match(r.sent[0].subject, /검토 1건/);

// 현황판 인원 불일치도 문제다.
r = run({matched: false});
assert.equal(r.sent.length, 1);
assert.match(r.sent[0].subject, /인원 불일치/);

// 방문 동기화 실패는 메일을 보낸 뒤 실행을 실패로 끝낸다.
r = run({visitorError: true});
assert.equal(r.sent.length, 1);
assert.match(r.sent[0].subject, /방문 동기화 실패/);
assert.match(String(r.error), /방문 동기화 실패/);

// 테스트 실행은 문제가 없어도 테스트 수신자에게 보낸다.
r = run({}, {dryRun: true, forceTestRecipient: true, label: '상세 테스트(미리보기)'});
assert.equal(r.sent.length, 1);
assert.match(r.sent[0].subject, /^\[TEST\] /);

// 메일 없는 미리보기는 문제가 있어도 보내지 않는다.
r = run({reconcileReview: [{reason: 'x'}]}, {dryRun: true, sendEmail: false});
assert.equal(r.sent.length, 0);

console.log('registration mail policy tests passed');
