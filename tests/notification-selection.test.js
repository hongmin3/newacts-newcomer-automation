// Validates: REQ-NOTI-001
const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const vm = require('node:vm');
const {spreadsheet, load} = require('./helpers/fake-sheets');
const h = load('education-project/교육 출석 현황 업데이트.gs');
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
  registered('included', '01011112222', '2026-10-25'),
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
  assert.deepEqual(Array.from(h.context.getNotStartedList_(cutoff), p => p.name), ['included']);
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
  assert.equal(h.sent.length, 1);
  const html = h.sent[0].htmlBody;
  assert.ok(html.includes('010-1111-2222'));
  assert.ok(html.includes(noti.executivePhones[1]));
  assert.ok(!html.includes(noti.executivePhones[0]), '발송용 번호를 만들 때 임원 번호로 거부 번호가 다시 들어가지 않는다');
  assert.equal(master.writes + registration.writes, 0);
});
