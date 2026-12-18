// Validates: REQ-MAILROUTING-012
// TEST-MAILROUTING-004: 온라인 등록 명단은 기준 시각보다 늦은 미처리 대상이 있을 때만 보낸다.
const assert = require('node:assert/strict');
const {load} = require('./helpers/fake-sheets');

const header = ['시간', '부서', '조치', '공개'];
const youth = '청년부 연결을 원합니다.';
const row = (iso, action = '', dept = youth, mark = 'x') => [new Date(iso), dept, action, mark];

const h = load('online-registration/Code.gs');
const sent = [];
let rows = [];
let failSend = false;
h.context.SpreadsheetApp.getActiveSpreadsheet = () => ({
  getUrl: () => 'https://example.invalid/',
  getSheetByName: name => name === '2025.1.1~' && {
    getDataRange: () => ({getValues: () => [header].concat(rows)}),
    isColumnHiddenByUser: () => false
  }
});
h.context.Utilities = {formatDate: () => '2026-12-10'};
let locked = 0;
h.context.LockService = {getDocumentLock: () => ({tryLock: () => { locked++; return true; }, releaseLock: () => { locked--; }})};
h.context.readOnlineRegistrationRouting_ = () => ({routing: {version: 'v'}, recipients: ['a@example.invalid']});
h.context.deliverOnlineRegistration_ = (_r, _s, message) => {
  if (failSend) throw new Error('mail down');
  sent.push(message);
};
const run = () => h.context.sendWeeklyNewFamilyReport();
const seen = () => h.properties.get('ONLINE_REGISTRATION_SEEN_UNTIL');

// 첫 실행, 대상 없음: 보내지 않고 연결 희망 행이 없으니 기준도 없다.
run();
assert.equal(sent.length, 0);
assert.equal(seen(), undefined);

// 첫 실행, 처리된 연결 희망 행만 있음: 보내지 않고 기준 시각만 저장한다.
rows = [row('2026-11-20T01:00:00Z', '연락함')];
run();
assert.equal(sent.length, 0);
assert.equal(seen(), String(new Date('2026-11-20T01:00:00Z').getTime()));

// 숫자가 아닌 기준값은 첫 실행으로 보고, 대상이 있으면 보낸다.
h.properties.set('ONLINE_REGISTRATION_SEEN_UNTIL', 'broken');
rows = [row('2026-12-01T01:00:00Z', '', youth, 'OLD_A'), row('2026-12-01T02:00:00Z', '', youth, 'OLD_B'), row('2026-12-02T01:00:00Z', '연락함')];
run();
assert.equal(sent.length, 1);
assert.equal(seen(), String(new Date('2026-12-02T01:00:00Z').getTime()), '조치된 행까지 포함한 가장 늦은 시각');
assert.equal(locked, 0, '잠금을 풀었다');

// 같은 명단 재실행: 0통.
run();
assert.equal(sent.length, 1);

// 비대상(다른 부서) 신규 행은 발송도 기준 이동도 일으키지 않는다.
const beforeOther = seen();
rows.push(row('2026-12-03T01:00:00Z', '', '기타'));
run();
assert.equal(sent.length, 1);
assert.equal(seen(), beforeOther);

// 처리 1명 + 신규 1명(미처리 인원수 2명 그대로): 1통, 본문에 예전 미처리와 신규가 모두 들어가고 처리한 사람은 빠진다.
rows[0][2] = '연락함';
rows.push(row('2026-12-05T01:00:00Z', '', youth, 'NEW_C'));
run();
assert.equal(sent.length, 2);
assert.match(sent[1].htmlBody, /OLD_B/);
assert.match(sent[1].htmlBody, /NEW_C/);
assert.doesNotMatch(sent[1].htmlBody, /OLD_A/);
assert.equal(seen(), String(new Date('2026-12-05T01:00:00Z').getTime()));

// 가장 늦은 행이 다른 부서로 바뀌어도 기준 시각은 뒤로 가지 않는다.
rows[rows.length - 1][1] = '기타';
run();
assert.equal(seen(), String(new Date('2026-12-05T01:00:00Z').getTime()));
rows[rows.length - 1][1] = youth;

// 조치가 지워진 예전 행은 새 대상이 아니다.
rows[0][2] = '';
run();
assert.equal(sent.length, 2);

// 발송 실패: 기준 시각을 유지하고 다음 실행에서 다시 보낸다.
rows.push(row('2026-12-06T01:00:00Z'));
const before = seen();
failSend = true;
assert.throws(run, /mail down/);
assert.equal(seen(), before);
failSend = false;
run();
assert.equal(sent.length, 3);
assert.equal(seen(), String(new Date('2026-12-06T01:00:00Z').getTime()));

// 본문에 인원수와 새 대상을 적고, 외부인이 쓴 글은 글자로만 넣는다.
rows.push(row('2026-12-07T01:00:00Z', '', youth, '<img src=x onerror=1>'));
run();
assert.match(sent.at(-1).htmlBody, /새로 들어온 1명 \/ 미처리 전체 \d+명/);
assert.equal(sent.at(-1).htmlBody.match(/새 대상<\/b>/g).length, 1);
assert.doesNotMatch(sent.at(-1).htmlBody, /<img/);

// 같은 날 이미 보냈으면 기준 시각을 옮기지 않아 새 대상이 다음 메일에 남는다.
rows.push(row('2026-12-08T01:00:00Z'));
const beforeRepeat = seen();
const deliver = h.context.deliverOnlineRegistration_;
h.context.deliverOnlineRegistration_ = () => false;
run();
assert.equal(seen(), beforeRepeat);
h.context.deliverOnlineRegistration_ = deliver;
run();
assert.equal(seen(), String(new Date('2026-12-08T01:00:00Z').getTime()));

// 시트 이름이 바뀌면 조용히 끝내지 않는다.
h.context.SpreadsheetApp.getActiveSpreadsheet = () => ({getUrl: () => '', getSheetByName: () => null});
assert.throws(run, /시트를 찾을 수 없습니다/);

console.log('online registration new-only tests passed');
