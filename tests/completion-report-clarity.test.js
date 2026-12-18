// Validates: REQ-REPORT-001
// 수료 보고가 빠진 인원·0명·미배정 명단·발송하지 못한 군을 숨기지 않는지 확인한다.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {spreadsheet, load} = require('./helpers/fake-sheets');

const dir = path.join(__dirname, '..', 'registration-project');
function setup(configuration) {
  const app = load('registration-project/등록새가족-군현황 자동 배치.gs');
  for (const file of ['등록 새가족 새가족교육 수료현황 자동화.gs', '이전 회기 이어받기.gs', 'OrgConfig.gs']) {
    vm.runInContext(fs.readFileSync(path.join(dir, file), 'utf8'), app.context);
  }
  const x = app.context;
  x.readRegistrationOrg_ = () => configuration;
  x.registrationContacts_ = () => ({admins: ['admin@example.test'], testRecipient: 'test@example.test'});
  x.mailRoutingDelivery_ = () => null;
  x.mailRouteGroupId_ = group => group.key;
  x.mails = [];
  x.sendRegistrationEmail_ = mail => {
    if (mail.subject.includes(x.failGroup)) throw new Error('일시 오류');
    x.mails.push(mail);
  };
  return app;
}
const org = {id: 'v', term: 2027, groups: [
  {id: 'a', key: '예', label: '예군', teams: ['가람']}, {id: 'b', key: '남', label: '남군', teams: ['나래']}, {id: 'c', key: '운', label: '운군', teams: ['다온']}
]};
let serial = 0;
const person = (team, weeks) => [++serial, '', team, 4, '이름' + serial, '', '0100000' + String(serial).padStart(4, '0'), '2026-10-04', ...weeks, '', '', ''];
const repeat = (count, make) => Array.from({length: count}, make);
const early = ['2026-10-11', '2026-10-18', '2026-10-25', '2026-11-01'];
const recent = ['2026-12-01', '2026-12-08', '2026-12-13', '2026-12-20'];
const none = ['', '', '', ''];
const rows = [...repeat(60, () => person('가람', early)), ...repeat(10, () => person('가람', recent)),
  ...repeat(10, () => person('가람', ['2026-12-13', '', '', ''])), ...repeat(19, () => person('나래', none)), person('없는팀', none), person('다온', none)];
const sync = {discrepancies: [], ambiguous: [1, 2, 3], unmatched: [1, 2, 3, 4, 5]};
const send = (app, extra = {}) => app.context.buildAndSendWeeklyReports_({sendEmail: true, syncResult: sync, previewRows: rows, label: '시험',
  recipients: {admins: ['admin@example.test'], groups: new Map([['예', ['a@example.test']], ['남', ['b@example.test']], ['운', []]])}, ...extra});

{
  const app = setup(org);
  const report = send(app);
  const [admin, ye, nam] = app.context.mails;
  assert.equal(app.context.mails.length, 3);
  const {total} = report;
  assert.equal(total.registered + total.completedEarlier + total.undatedCompletions, rows.length, '집계 대상과 뺀 인원의 합은 전체다');
  for (const text of [admin.body, admin.htmlBody]) {
    assert.match(text, /전체 101명 중 2026-12-20 전에 수료한 60명을 뺀 41명으로 계산했습니다/);
    assert.match(text, /중복 전화번호: 3건/);
    assert.match(text, /교육 미매칭: 5건/);
    assert.match(text, /보내지 않은 군: 운군/);
  }
  assert.match(admin.htmlBody, /군 미배정 명단 \(전체 인원이 아닙니다\)/);
  assert.doesNotMatch(ye.htmlBody, /군 미배정 명단|중복 전화번호/);
  // 0명은 빈칸이 아니라 0으로 보인다.
  assert.match(nam.htmlBody, /수료<\/div><div[^>]*>0<\/div>/);
  assert.doesNotMatch(nam.htmlBody, /font-weight:700"><\/div>/);
}
{
  // 한 군의 발송이 실패해도 뒤 군은 받고, 실패는 군 이름과 함께 알린다.
  const app = setup(org);
  app.context.failGroup = '예군';
  const report = send(app);
  assert.deepEqual(app.context.mails.map(mail => mail.subject.includes('남군')), [false, true]);
  assert.throws(() => app.context.assertCompletionReportsSent_(report), /1건.*예군/);
}
{
  const app = setup(org);
  send(app, {recipients: {admins: ['admin@example.test'], held: true, groups: new Map(org.groups.map(group => [group.key, []]))}});
  assert.equal(app.context.mails.length, 1);
  assert.match(app.context.mails[0].htmlBody, /군별 보고 보류/);
  app.context.mails.length = 0;
  send(app, {syncResult: null, recipients: {admins: ['admin@example.test'], held: true, groups: new Map(org.groups.map(group => [group.key, []]))}});
  assert.match(app.context.mails[0].body, /군별 보고 보류/, '수동 실행의 글 본문에도 보인다');
}
{
  // 같은 번호의 가족은 이름이 같은 사람에게만 교육 기록을 붙이고, 표기만 다른 군은 불일치로 세지 않는다.
  const app = setup(org);
  const config = app.evaluate('REGISTRATION_AUTOMATION');
  const reg = (name, phone, group = '예군') => ['', '2027-01-10', 4, group, '가람', name, '', '', '', phone, ''];
  const edu = (name, phone) => [1, 4, '예', '가람', name, '', phone, '2027-01-17', '2027-01-24', '2027-01-31', '2027-02-07', '', ''];
  const book = spreadsheet('r', {
    [config.registrationSheetName]: [Array(11).fill('h'), reg('어머니', '01000000001'), reg('아들', '01000000001'), reg('표기차이', '01000000002')],
    [config.completionSheetName]: [Array(15).fill('h')]
  });
  const education = spreadsheet('e', {[config.educationSheetName]: [Array(13).fill('h'), edu('어머니', '01000000001'), edu('표기 다른이', '01000000002')]});
  app.context.getRegistrationSpreadsheet_ = () => book;
  app.context.SpreadsheetApp.openById = () => education;
  app.context.readCarryOverRegistrations_ = () => ({rows: [], windowPhones: new Set(), manualByPhone: new Map()});
  const result = app.context.syncCompletionData_({dryRun: true});
  assert.deepEqual(Array.from(result.previewRows, row => Boolean(row[11])), [true, false, true]);
  assert.equal(result.ambiguous.length, 1);
  assert.equal(result.discrepancies.length, 0);
}
{
  // 연도 없는 수료일은 이미 지난 날로 읽고, 연도가 적힌 값은 그대로 둔다.
  const app = setup(org);
  vm.runInContext("const RealDate = Date; globalThis.Date = class extends RealDate { constructor(...a) { super(...(a.length ? a : ['2027-01-05T09:00:00+09:00'])); } };", app.context);
  assert.equal(app.context.completionReportDateKey_('11/22'), '2026-11-22');
  assert.equal(app.context.completionReportDateKey_('1/3'), '2027-01-03');
  assert.equal(app.context.completionReportDateKey_('2027-11-22'), '2027-11-22');
}
console.log('수료 보고 인원·0명·미배정·발송 실패 표시 검사 통과');
