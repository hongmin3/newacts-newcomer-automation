// Validates: REQ-NOTI-001
const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const vm = require('node:vm');
const {spreadsheet, load} = require('./helpers/fake-sheets');
const h = load('education-project/교육 출석 현황 업데이트.gs');
vm.runInContext(fs.readFileSync(require.resolve('../education-project/MailRouting.gs'), 'utf8'), h.context);
h.context.mailRouteDigest_ = text => text;
h.context.educationMailSnapshot_ = () => null;
vm.runInContext(fs.readFileSync(require.resolve('../education-project/문자 명단 리스트.gs'), 'utf8'), h.context);
const edu = h.evaluate('EDUCATION_AUTOMATION'), noti = h.evaluate('NOTIFICATION_CONFIG');
const make = (name, phone, week1, week4 = '', optOut = '') => [1, '', '조', '보배', name, '', phone, week1, '', '', week4, optOut];
const master = spreadsheet('master', {[edu.masterSheetName]: [Array(13).fill('header'),
  make('included', '01011112222', '2026-10-25'),
  make('duplicate', '+82 (0)10-1111-2222', '2026-10-25'),
  make('old', '01011112223', '2025-10-25'),
  make('completed', '01011112224', '2026-10-25', '수료'),
  make('opt-out', '01011112225', '2026-10-25', '', 'o'),
  make('completion-opt-out', '010-1111-2226', '2026-10-25'),
  make('attendance-opt-out-duplicate', '010-1111-2227', '2026-10-25'),
  make('attendance-opt-out', 1011112227, '2025-10-25', '수료', ' o '),
  make('executive-opt-out', noti.executivePhones[0], '2026-10-25', '', 'O')
]});
const registered = (name, phone, date, week = '', opt = '') => [1, '조', '보배', '', name, '', phone, date, week, '', '', '', opt];
const registration = spreadsheet('registration', {[noti.registrationSheetName]: [Array(13).fill('header'),
  registered('not-started', '01011112229', '2026-10-25'),
  registered('included', 1011112222, '2026-10-25'),
  registered('started', '01011112223', '2026-10-25', '2026-10-25'),
  registered('old', '01011112224', '2025-10-25'),
  registered('opt-out', '01011112225', '2026-10-25', '', 'O'),
  registered('completion-opt-out-duplicate', 1011112226, '2026-10-25'),
  registered('completion-opt-out', '+82 10-1111-2226', '2025-10-25', '2025-11-01', ' o '),
  registered('attendance-opt-out-duplicate', '+82 010-1111-2227', '2026-10-25'),
  registered('shared-number', '010-1111-2228', '2026-10-25'),
  registered('shared-number-opt-out', '010 1111 2228', '2026-10-25', '', ' O ')
]});
h.context.SpreadsheetApp.openById = id => {
  if (id === edu.masterSpreadsheetId) return master;
  assert.equal(id, noti.registrationSpreadsheetId);
  return registration;
};
const cutoff = new Date('2026-10-01T00:00:00+09:00');
test('진행 중 명단에서 수료현황 거부와 출석 중복 번호를 제외한다', () => {
  assert.deepEqual(Array.from(h.context.getEducationInProgressList_(cutoff), p => p.name), ['included']);
});

test('미진행 명단에서 같은 번호의 다른 줄과 교육 출석에 적힌 거부를 반영한다', () => {
  assert.deepEqual(Array.from(h.context.getNotStartedList_(cutoff), p => p.name), ['not-started']);
  assert.equal(h.sent.length, 0);
  assert.equal(master.writes + registration.writes, 0);
});

test('토요일 문자용 번호에 거부 번호를 넣지 않는다', () => {
  h.context.Date = class extends Date {
    constructor(...args) {
      super(...(args.length ? args : ['2026-12-12T09:00:00+09:00']));
    }
  };
  assert.deepEqual({ ...h.context.sendNewcomerNotificationsTrigger() },
    { educationInProgress: 1, notStarted: 1 });
  // 운영 발송은 수신자마다 한 통씩 나간다.
  assert.equal(h.sent.length, new Set(edu.productionRecipients).size);
  assert.ok(h.sent.every(mail => !mail.to.includes(',')));
  const html = h.sent[0].htmlBody;
  assert.ok(html.includes('010-1111-2222'));
  assert.ok(html.includes(noti.executivePhones[1]));
  assert.ok(!html.includes(noti.executivePhones[0]), '발송용 번호를 만들 때 임원 번호로 거부 번호가 다시 들어가지 않는다');
  assert.equal(master.writes + registration.writes, 0);
});

test('번호 표기·주차·연도를 바로잡고 뺀 줄 수를 알린다', () => {
  h.context.Date = class extends Date {
    constructor(...args) { super(...(args.length ? args : ['2027-01-02T08:00:00+09:00'])); }
  };
  const limit = new Date('2026-09-19T00:00:00+09:00');
  const day = date => new Intl.DateTimeFormat('sv-SE', {timeZone: 'Asia/Seoul'}).format(date);
  assert.equal(day(h.context.parseNotificationDate_('12/20')), '2026-12-20');
  assert.equal(day(h.context.parseNotificationDate_('1/2')), '2027-01-02');
  const row = (name, phone, w1, w2, w3) => [1, '', '조', '보배', name, '', phone, w1, w2, w3, '', ''];
  const data = {optOutPhones: new Set(['01000000009']), completionRows: [], stats: {noContact: 0, optOut: 0, invalidPhone: 0, undated: 0},
    attendanceRows: [row('숫자번호', 1011112222, '12/20', '', ''), row('건너뜀', '01000000002', '2026-12-06', '', '2026-12-20'),
      row('지난봄', '01000000003', '3/8', '', ''), row('번호없음', '', '2026-12-20', '', ''), row('거부', '01000000009', '2026-12-20', '', ''),
      row('짧은번호', '010-123', '', '', '')]};
  const list = h.context.getEducationInProgressList_(limit, data);
  assert.deepEqual(Array.from(list, p => [p.name, p.phone, p.status]), [
    ['숫자번호', '010-1111-2222', '1주차 완료'], ['건너뜀', '010-0000-0002', '1·3주차 출석'], ['짧은번호', '010123', '교육 시작 전']]);
  assert.deepEqual({...data.stats}, {noContact: 1, optOut: 1, invalidPhone: 1, undated: 1});
  // 한 번호를 같이 쓰는 가족은 교육을 시작한 사람만 미진행에서 뺀다.
  const person = (name, phone) => [1, '조', '보배', '', name, '', phone, '2026-12-13', '', '', '', '', ''];
  const family = {optOutPhones: new Set(), attendanceRows: [row('어머니', '01000000021', '2026-12-20', '', ''), row('표기 다름', '01000000022', '2026-12-20', '', '')],
    completionRows: [person('어머니', '01000000021'), person('아들', '01000000021'), person('다른표기', '01000000022')]};
  assert.deepEqual(Array.from(h.context.getNotStartedList_(limit, family), p => p.name), ['아들']);
  const shared = {optOutPhones: new Set(), attendanceRows: [row('첫째', '01000000031', '2026-12-20', '', ''), row('둘째', '01000000031', '2026-12-20', '', '')],
    completionRows: [person('셋째', '01000000031'), [...person('2주차부터', '01000000032').slice(0, 9), '2026-12-20', '', '', '']]};
  assert.deepEqual(Array.from(h.context.getNotStartedList_(limit, shared), p => p.name), ['셋째']);
  const blank = {...data, attendanceRows: [Array(13).fill('')], stats: {noContact: 0, optOut: 0, invalidPhone: 0, undated: 0}};
  h.context.getEducationInProgressList_(limit, blank);
  assert.equal(blank.stats.noContact, 0, '빈 줄은 빠진 사람으로 세지 않는다');
  assert.equal(h.context.parseNotificationDate_('2/30'), null);
  h.context.educationContacts_ = () => ({executivePhones: []});
  assert.match(h.context.createNotificationHtml_(list, [], '기간', new Set(), data.stats), /문자 거부 1건, 이름·번호 없음 1건/);
});
