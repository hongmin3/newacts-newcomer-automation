// Validates: REQ-EDU-001, REQ-EDU-002, REQ-EDU-004, REQ-MAIL-002
const assert = require('node:assert/strict');
const {spreadsheet, load} = require('./helpers/fake-sheets');
function setup(rows) {
  const h = load('education-project/교육 출석 현황 업데이트.gs');
  const config = h.evaluate('EDUCATION_AUTOMATION');
  const master = spreadsheet('master', {[config.masterSheetName]: [Array(13).fill('header')]});
  const source = spreadsheet('source', {[config.sourceSheetName]: [Array(10).fill('header'), ...rows]});
  h.context.SpreadsheetApp.openById = id => id === config.masterSpreadsheetId ? master : source;
  h.properties.set(config.cursorProperty, '0');
  return {...h, config, master, source, run: options => h.context.processPendingAttendance_(options)};
}
const response = (date, week = '1주차', phone = '01011112222', name = 'sample') =>
  [new Date(date), '', week, '', name, phone, '남', '', '조군', '보배'];
// 검토가 필요한 결과는 메일 실패 뒤 다음 실행에서 대기 보고를 다시 보낸다.
// 같은 실행의 정상 반영분(1주차 추가)은 메일 실패와 관계없이 시트에 남고 두 번 들어가지 않는다.
const h = setup([response('2026-10-25T03:00:00Z'), response('2026-10-25T04:00:00Z', '7주차', '01099998888', 'other')]);
h.context.MailApp.sendEmail = () => {throw Error('mail unavailable');};
assert.throws(() => h.run({dryRun: false, sendEmail: true}), /mail unavailable/);
assert.equal(h.master.getSheetByName(h.config.masterSheetName).rows.length, 2);
assert.equal(h.context.getEducationOperationalStatus().pendingReports, 1);
h.context.MailApp.sendEmail = mail => h.sent.push(mail);
h.run({dryRun: false, sendEmail: true});
assert.equal(h.sent.length, 1, '새 응답이 없어도 대기 보고를 보낸다');
h.run({dryRun: false, sendEmail: true});
assert.equal(h.sent.length, 1);
assert.equal(h.context.getEducationOperationalStatus().pendingReports, 0);
assert.equal(h.master.getSheetByName(h.config.masterSheetName).rows.length, 2, '재실행이 행을 다시 추가하지 않는다');

// TEST-MAIL-003: 검토가 없는 정상 반영은 결과 메일을 보내지 않고 보고 대기도 남기지 않는다.
const normal = setup([response('2026-10-25T03:00:00Z'), response('2026-11-01T03:00:00Z', '2주차')]);
normal.context.MailApp.sendEmail = () => {throw Error('정상 결과는 메일을 보내면 안 된다');};
const normalResult = normal.run({dryRun: false, sendEmail: true});
const normalRow = normal.master.getSheetByName(normal.config.masterSheetName).rows;
assert.equal(normalRow.length, 2);
assert.equal(normalRow[1][7], '2026-10-25'); assert.equal(normalRow[1][8], '2026-11-01', '2주차 출석도 반영한다');
void normalResult;
assert.equal(normal.context.getEducationOperationalStatus().pendingReports, 0);
assert.equal(normal.sent.length, 0);

// REQ-ATTEND-001: 같은 날 이어서 낸 두 주차는 검토로 빠지지 않고 같은 일요일 날짜로 모두 남는다.
const sameDay = setup([response('2026-10-25T03:05:00Z', '2주차'), response('2026-10-25T03:00:00Z')]);
const sameDayResult = sameDay.run({dryRun: false, sendEmail: false});
const sameDayRow = sameDay.master.getSheetByName(sameDay.config.masterSheetName).rows[1];
assert.deepEqual([sameDayRow[7], sameDayRow[8]], ['2026-10-25', '2026-10-25']);
assert.equal(sameDayResult.review.length, 0);

const review = setup([response('2026-10-25T03:00:00Z', '7주차')]);
review.run({dryRun: false, sendEmail: false});
assert.equal(review.context.getEducationOperationalStatus().unresolvedReviews, 1);
review.source.getSheetByName(review.config.sourceSheetName).rows[1][2] = '1주차';
const cursor = review.properties.get(review.config.cursorProperty);
review.context.reprocessEducationReviews();
assert.equal(review.context.getEducationOperationalStatus().unresolvedReviews, 0);
assert.equal(review.master.getSheetByName(review.config.masterSheetName).rows.length, 2);
assert.equal(review.properties.get(review.config.cursorProperty), cursor);
assert.equal(review.sent.length, 0, '검토 재처리는 메일을 보내지 않는다');

const preview = setup([response('2026-10-25T03:00:00Z')]);
const before = JSON.stringify([...preview.properties]);
preview.run({dryRun: true, sendEmail: false});
assert.equal(preview.master.writes, 0);
assert.equal(preview.source.writes, 0);
assert.equal(JSON.stringify([...preview.properties]), before);
assert.equal(preview.master.getSheets().length, 1);

// 최신순 입력도 오래된 응답부터 처리하고, 같은 전화번호의 2주차를 이어 붙인다.
const ordered = setup([response('2026-11-01T03:00:00Z', '2주차'), response('2026-10-25T03:00:00Z')]);
ordered.run({dryRun: false, sendEmail: false});
const orderedRow = ordered.master.getSheetByName(ordered.config.masterSheetName).rows[1];
assert.equal(orderedRow[7], '2026-10-25'); assert.equal(orderedRow[8], '2026-11-01');
const noNewMail = setup([]); noNewMail.run({dryRun: false, sendEmail: true});
assert.equal(noNewMail.sent.length, 0);

for (const phase of ['before', 'after']) {
  // 검토 건이 섞인 실행이 중간에 끊겨도 반영은 한 번만 하고 대기 보고는 살아남는다(REQ-EDU-004).
  const interrupted = setup([response('2026-10-25T03:00:00Z'), response('2026-10-25T04:00:00Z', '7주차', '01099998888', 'other')]); let fail = true;
  interrupted.master.fail = write => {
    if (fail && write.name === interrupted.config.masterSheetName && write.phase === phase) {
      fail = false; throw Error('attendance unavailable');
    }
  };
  assert.throws(() => interrupted.run({dryRun: false, sendEmail: false}), /attendance unavailable/);
  interrupted.run({dryRun: false, sendEmail: false});
  assert.equal(interrupted.master.getSheetByName(interrupted.config.masterSheetName).rows.length, 2);
  assert.equal(interrupted.context.getEducationOperationalStatus().pendingReports, 1);
}

const match = setup([]);
const masterSheet = match.master.getSheetByName(match.config.masterSheetName);
const masterRow = [1, '4부', '조', '보배', 'sample', '남', '010-1111-2222', 'kept', '', '', '', '', ''];
masterSheet.rows.push(masterRow.slice());
let actual = match.context.processAttendanceRows_([{sourceRow: 2, values: response('2026-10-25T03:00:00Z')}], {dryRun: false});
assert.equal(actual.duplicates.length, 1); assert.equal(masterSheet.rows[1][7], 'kept');
actual = match.context.processAttendanceRows_([{sourceRow: 2, values: response('2026-10-25T03:00:00Z', '2주차', '01099998888')}], {dryRun: false});
assert.equal(actual.review.length, 1, '이름만 일치하면 자동 반영하지 않는다');
masterSheet.rows.push(masterRow.slice());
actual = match.context.processAttendanceRows_([{sourceRow: 2, values: response('2026-10-25T03:00:00Z', '2주차')}], {dryRun: false});
assert.equal(actual.review.length, 1, '전화번호 중복은 검토한다');

const late = setup([response('2026-10-26T03:00:00Z')]);
assert.equal(late.run({dryRun: true, sendEmail: false}).review.length, 1);
const ambiguous = setup([response('2026-10-25T03:00:00Z', '7주차')]);
ambiguous.run({dryRun: false, sendEmail: false});
ambiguous.source.getSheetByName(ambiguous.config.sourceSheetName).rows.push(response('2026-10-25T03:00:00Z'));
assert.throws(() => ambiguous.context.reprocessEducationReviews(), /一つ|하나로/);
assert.equal(ambiguous.master.getSheetByName(ambiguous.config.masterSheetName).rows.length, 1);
const collision = setup([response('2026-10-25T03:00:00Z', '7주차'), response('2026-10-25T03:00:00Z', '1주차', '01099998888', 'other')]);
collision.run({dryRun: false, sendEmail: false});
assert.equal(collision.context.getEducationOperationalStatus().unresolvedReviews, 1, '같은 시각의 정상 응답이 검토 항목을 해결 처리하지 않는다');

const old = setup([response('2026-10-25T03:00:00Z', '7주차')]);
old.run({dryRun: false, sendEmail: false});
const newest = response('2026-11-01T03:00:00Z'); newest[9] = '새힘';
old.source.getSheetByName(old.config.sourceSheetName).rows.push(newest);
old.run({dryRun: false, sendEmail: false});
old.source.getSheetByName(old.config.sourceSheetName).rows[1][2] = '1주차';
old.context.reprocessEducationReviews();
assert.equal(old.master.getSheetByName(old.config.masterSheetName).rows[1][3], '새힘', '검토 재처리가 현재 군·팀을 되돌리지 않는다');
const changed = setup([response('2026-10-25T03:00:00Z', '2주차')]);
const cm = changed.master.getSheetByName(changed.config.masterSheetName);
cm.rows.push([1, '4부', '조', '보배', 'sample', '남', '010-1111-2222']);
let once = true;
changed.master.fail = w => {if (once && w.name === changed.config.masterSheetName && w.phase === 'before') {once = false; throw Error('pause');}};
assert.throws(() => changed.run({dryRun: false, sendEmail: false}), /pause/);
cm.rows.push([2, '4부', '조', '보배', 'other', '남', '010-1111-2222']);
changed.run({dryRun: false, sendEmail: true});
assert.equal(changed.context.getEducationOperationalStatus().unresolvedReviews, 1, '복구 중 새 충돌은 검토로 보존한다');
assert.match(changed.sent[0].htmlBody, /검토/);
assert.equal(changed.context.readEducationBatches_()[0].data.result.updated, 0, '반영하지 못한 출석을 성공으로 보고하지 않는다');
// 메일 확인용 테스트 실행(runEducationTest)은 검토 조건을 거치지 않고 바로 보낸다.
const eduSource = require('node:fs').readFileSync('education-project/교육 출석 현황 업데이트.gs', 'utf8').replace(/\r\n/g, '\n');
const lastSunday = eduSource.match(/function processAttendanceForLastSunday_[\s\S]*?\n}\n/)[0];
assert.match(lastSunday, /sendEducationReport_\(/);
assert.doesNotMatch(lastSunday, /shouldSendEducationReport_/);
console.log('education-recovery tests passed');

// REQ-EDU-004: 메일 수신 설정이 연결된 상태에서 보고 한 통이 실패해도 새 응답은 계속 반영하고 다음 실행에서 다시 보낸다.
{
  const routed = setup([response('2026-10-25T03:00:00Z'), response('2026-10-25T04:00:00Z', '7주차', '01099998888', 'other')]);
  require('node:vm').runInContext(require('node:fs').readFileSync(require.resolve('../education-project/MailRouting.gs'), 'utf8'), routed.context);
  routed.context.mailRouteDigest_ = text => text;
  routed.context.educationMailSnapshot_ = () => ({version: 'v1'});
  routed.context.educationMailRecipients_ = () => ['a@example.test'];
  const send = routed.context.MailApp.sendEmail;
  const members = () => routed.master.getSheetByName(routed.config.masterSheetName).rows.length - 1;
  const add = (date, phone, name) => routed.source.getSheetByName(routed.config.sourceSheetName).rows.push(response(date, '1주차', phone, name));
  routed.context.MailApp.sendEmail = () => {throw Error('mail unavailable');};
  assert.throws(() => routed.run({dryRun: false, sendEmail: true}), /출석 반영은 끝났지만/);
  assert.equal(members(), 1);
  add('2026-11-01T03:00:00Z', '01033334444', 'second');
  assert.throws(() => routed.run({dryRun: false, sendEmail: true}), /mail unavailable/);
  assert.equal(members(), 2, '보고가 계속 실패해도 새 응답은 반영한다');
  routed.context.MailApp.sendEmail = send;
  routed.run({dryRun: false, sendEmail: true});
  assert.equal(routed.sent.length, 1);
  assert.equal(routed.context.getEducationOperationalStatus().pendingReports, 0);
  routed.run({dryRun: false, sendEmail: true});
  assert.equal(routed.sent.length, 1, '보낸 보고는 다시 보내지 않는다');
}
// 기준 시각이 없으면 예약 실행이 성공으로 끝나지 않는다.
{
  const missing = setup([response('2026-10-25T03:00:00Z')]);
  missing.properties.delete(missing.config.cursorProperty);
  missing.context.educationMailSnapshot_ = () => null;
  assert.throws(() => missing.run({dryRun: false, sendEmail: true}), /처리 기준 시각이 없습니다/);
  assert.equal(missing.run({dryRun: true, sendEmail: false}).initializationRequired, true);
}
