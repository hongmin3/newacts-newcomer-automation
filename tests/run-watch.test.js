// Validates: REQ-WATCH-001
// TEST-WATCH-001: 세 프로젝트의 예약 진입 함수를 불러 성공 기록, 지연 판정, 반복 억제, 오류 격리를 확인한다.
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');
const {spreadsheet, load} = require('./helpers/fake-sheets');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const TAB = '_예약_실행_기록';
const OPERATOR = 'operator@example.invalid';
const ROW = {REG_MAINTENANCE: 1, EDUCATION_UPDATE: 2, COMPLETION_REPORT: 3, SMS_LIST: 4, ONLINE_REGISTRATION: 5};
const kst = text => new Date(text.replace(' ', 'T') + ':00+09:00');

// 설정 파일 하나를 세 프로젝트가 함께 쓴다. 스크립트 속성과 잠금은 프로젝트마다 따로다.
function system({route = {state: '적용', to: [OPERATOR]}} = {}) {
  const json = JSON.stringify({format: 2, orgVersion: 'o', groups: [],
    routes: {REG_MAINTENANCE: {'': route}, ONLINE_REGISTRATION: {'': {state: '적용', to: ['list@example.invalid']}}},
    contacts: {educationAdmins: ['a@example.invalid'], registrationAdmins: ['a@example.invalid'],
      testRecipient: ['tester@example.invalid'], executivePhones: []}});
  const digest = crypto.createHash('sha256').update(json).digest('hex');
  const book = spreadsheet('settings', {'_메일_적용본': [['현재', 'v1'], [], ['v1', digest, json]]});
  const clock = {now: kst('2026-12-21 08:30')};
  const logs = [];
  function project(files) {
    const h = load(files[0]);
    h.context.Date = class extends Date {
      constructor(...args) { super(...(args.length ? args : [clock.now])); }
      static now() { return clock.now.getTime(); }
    };
    h.context.console = {log: text => logs.push(String(text)), error() {}};
    h.context.SpreadsheetApp = {flush() {}, openById: () => book};
    h.context.Utilities = {
      formatDate: (date, _zone, format) => {
        const text = new Date(new Date(date).getTime() + 9 * 3600000).toISOString();
        return format.includes('HH') ? text.slice(0, 16).replace('T', ' ') : text.slice(0, 10);
      },
      DigestAlgorithm: {}, Charset: {},
      computeDigest: (_a, text) => [...crypto.createHash('sha256').update(text).digest()].map(b => b > 127 ? b - 256 : b)
    };
    files.slice(1).forEach(file => vm.runInContext(read(file), h.context));
    return h;
  }
  const shared = dir => [`${dir}/MailRouting.gs`, `${dir}/OpsContacts.gs`, `${dir}/RunWatch.gs`];
  const edu = project(['education-project/교육 출석 현황 업데이트.gs', 'education-project/문자 명단 리스트.gs', ...shared('education-project')]);
  const reg = project(['registration-project/등록새가족-군현황 자동 배치.gs',
    'registration-project/등록 새가족 새가족교육 수료현황 자동화.gs', ...shared('registration-project')]);
  const online = project(['online-registration/Code.gs', 'online-registration/OnlineRecipientRouting.gs', ...shared('online-registration')]);
  edu.context.educationContacts_ = () => ({admins: [], testRecipient: 'tester@example.invalid', executivePhones: []});
  reg.context.registrationContacts_ = () => ({admins: [], testRecipient: 'tester@example.invalid'});
  const ok = () => ({done: true});
  edu.context.processPendingAttendance_ = ok;
  edu.context.sendNewcomerNotifications_ = ok;
  reg.context.runRegistrationMaintenance_ = ok;
  reg.context.writeRegistrationCompletionScope_ = ok;
  reg.context.runRegistrationReporting_ = ok;
  online.context.sendWeeklyNewFamilyReportLocked_ = ok;
  const entry = {
    REG_MAINTENANCE: [reg, 'runAllAutomationTrigger'], COMPLETION_REPORT: [reg, 'runSystem'],
    EDUCATION_UPDATE: [edu, 'main'], SMS_LIST: [edu, 'sendNewcomerNotifications'],
    ONLINE_REGISTRATION: [online, 'sendWeeklyNewFamilyReport']
  };
  const run = (job, at) => { clock.now = kst(at); const [h, name] = entry[job]; return h.context[name](); };
  const cell = (job, column) => book.getSheetByName(TAB)?.rows[ROW[job]]?.[column] ?? '';
  const sent = () => [edu, reg, online].flatMap(h => h.sent);
  return {book, edu, reg, online, run, cell, sent, logs, clock};
}

// 12월 20일(일)부터 한 주를 예정대로 실행한다. skip에 든 실행은 건너뛴다.
const WEEK = [
  ['ONLINE_REGISTRATION', '2026-12-20 10:38'],
  ['REG_MAINTENANCE', '2026-12-21 08:30'], ['ONLINE_REGISTRATION', '2026-12-21 10:38'],
  ['ONLINE_REGISTRATION', '2026-12-22 10:38'], ['EDUCATION_UPDATE', '2026-12-22 17:30'],
  ['ONLINE_REGISTRATION', '2026-12-23 10:38'], ['ONLINE_REGISTRATION', '2026-12-24 10:38'],
  ['ONLINE_REGISTRATION', '2026-12-25 10:38'], ['COMPLETION_REPORT', '2026-12-25 11:30'],
  ['SMS_LIST', '2026-12-26 08:30'], ['ONLINE_REGISTRATION', '2026-12-26 10:38']
];
function runWeek(s, skip = () => false, offsetDays = 0) {
  for (const [job, at] of WEEK) {
    const time = new Date(kst(at).getTime() + offsetDays * 86400000 + 9 * 3600000).toISOString().slice(0, 16).replace('T', ' ');
    if (!skip(job)) s.run(job, time);
  }
}
const start = s => { s.run('SMS_LIST', '2026-12-19 08:30'); s.run('ONLINE_REGISTRATION', '2026-12-19 10:38'); };

test('세 프로젝트의 감시 코드가 같고 새 권한이 필요한 서비스를 쓰지 않는다', () => {
  const source = read('education-project/RunWatch.gs');
  assert.equal(read('registration-project/RunWatch.gs'), source);
  assert.equal(read('online-registration/RunWatch.gs'), source);
  assert.doesNotMatch(source, /\b(ScriptApp|Session|DriveApp|UrlFetchApp|GmailApp|MailApp|HtmlService|FormApp)\b/);
  assert.equal(source.match(/RUN_WATCH_BOOK = '([^']+)'/)[1],
    read('online-registration/OnlineRecipientRouting.gs').match(/ONLINE_ROUTING_BOOK = '([^']+)'/)[1]);
});

test('모두 제때 끝나면 첫 주부터 메일이 없고 자기 줄에만 성공 시각이 남는다', () => {
  const s = system();
  start(s);
  assert.equal(s.cell('SMS_LIST', 1).getTime(), kst('2026-12-19 08:30').getTime());
  assert.equal(s.cell('REG_MAINTENANCE', 1), '', '실행하지 않은 작업은 비어 있다');
  runWeek(s); runWeek(s, undefined, 7);
  assert.equal(s.sent().length, 0);
  assert.equal(s.book.getSheetByName(TAB).rows.length, 6, '줄이 늘지 않는다');
  assert.equal(s.book.getSheetByName(TAB).hidden, true);
  assert.equal(s.cell('REG_MAINTENANCE', 1).getTime(), kst('2026-12-28 08:30').getTime());
  assert.deepEqual(s.logs.filter(line => /감시/.test(line)), []);
});

test('멈춘 주간 작업은 그날 온라인 등록 실행이 한 번 알리고 7일마다 다시 알린다', () => {
  const s = system();
  start(s);
  runWeek(s, job => job === 'REG_MAINTENANCE');
  assert.equal(s.sent().length, 1, '여러 프로젝트가 봐도 한 통이다');
  assert.equal(s.online.sent.length, 1);
  const mail = s.online.sent[0];
  assert.equal(mail.to, OPERATOR, '온라인 등록 명단 수신자에게 보내지 않는다');
  assert.match(mail.subject, /예약 실행 확인 필요 \| 등록 유지관리$/);
  assert.match(mail.body, /마지막 성공: 기록 없음/);
  assert.equal(s.cell('REG_MAINTENANCE', 2).getTime(), kst('2026-12-21 10:38').getTime());
  runWeek(s, job => job === 'REG_MAINTENANCE', 7);
  runWeek(s, job => job === 'REG_MAINTENANCE', 14);
  assert.equal(s.sent().length, 3, '계속 멈춰 있으면 7일마다 한 통');
  // 다시 성공한 뒤 또 늦으면 새 지연으로 알린다.
  s.run('REG_MAINTENANCE', '2027-01-10 12:00');
  s.run('ONLINE_REGISTRATION', '2027-01-10 12:30');
  assert.equal(s.sent().length, 3);
  s.run('ONLINE_REGISTRATION', '2027-01-11 10:38');
  assert.equal(s.sent().length, 4);
  assert.match(s.online.sent[3].body, /마지막 성공: 2027-01-10 12:00/);
});

test('온라인 등록이 멈추면 교육·등록 실행이 알린다', () => {
  const s = system();
  start(s);
  runWeek(s, job => job === 'ONLINE_REGISTRATION');
  assert.equal(s.sent().length, 1);
  assert.equal(s.reg.sent.length, 1, '토요일 뒤 첫 월요일 실행이 알린다');
  assert.equal(s.reg.sent[0].to, OPERATOR);
  assert.match(s.reg.sent[0].subject, /온라인 등록 명단/);
});

test('반복은 7일째에 하고, 회복한 뒤의 새 지연은 7일 안이라도 알린다', () => {
  const s = system();
  start(s);
  for (const [day, count] of [['21', 1], ['22', 1], ['27', 2], ['28', 3]]) {
    // 21일 월요일 등록 유지관리, 27일 나머지 주간 작업, 28일 등록 유지관리 7일째.
    s.run('ONLINE_REGISTRATION', `2026-12-${day} 10:38`);
    assert.equal(s.sent().length, count, day);
  }
  assert.doesNotMatch(s.sent()[1].subject, /등록 유지관리/);
  assert.match(s.sent()[2].subject, /\| 등록 유지관리$/);

  const r = system();
  start(r);
  r.run('REG_MAINTENANCE', '2026-12-21 08:30');
  assert.equal(r.sent().length, 1);
  r.run('ONLINE_REGISTRATION', '2026-12-22 10:38');
  const before = r.reg.sent.length;
  r.run('COMPLETION_REPORT', '2026-12-25 11:30');
  assert.equal(r.reg.sent.length, before + 1);
  assert.match(r.reg.sent.at(-1).subject, /온라인 등록 명단/);
});

test('예정 뒤 2시간까지는 기다리고 자기 프로젝트 작업은 보지 않는다', () => {
  for (const [at, count] of [['2026-12-21 09:59', 0], ['2026-12-21 10:00', 1]]) {
    const s = system();
    start(s);
    s.run('ONLINE_REGISTRATION', '2026-12-20 10:38');
    s.run('ONLINE_REGISTRATION', at);
    assert.equal(s.sent().length, count, at);
  }
  const s = system();
  start(s);
  s.run('ONLINE_REGISTRATION', '2026-12-21 08:00');
  s.run('COMPLETION_REPORT', '2026-12-21 15:00');
  assert.equal(s.sent().length, 0, '등록 프로젝트는 자기 월요일 작업을 알리지 않는다');
});

test('늦은 작업이 여럿이면 한 통에 모은다', () => {
  const s = system();
  start(s);
  s.run('ONLINE_REGISTRATION', '2026-12-26 10:38');
  assert.equal(s.sent().length, 1);
  for (const label of ['등록 유지관리', '교육 출석 반영', '수료·주간 통계', '문자공지 명단']) {
    assert.ok(s.sent()[0].body.includes(label), label);
  }
});

test('실패한 실행은 성공으로 적지 않고 원래 오류를 올리며 다른 작업은 확인한다', () => {
  const s = system();
  start(s);
  s.online.context.sendWeeklyNewFamilyReportLocked_ = () => { throw new Error('원래 오류'); };
  assert.throws(() => s.run('ONLINE_REGISTRATION', '2026-12-21 10:38'), /원래 오류/);
  assert.equal(s.cell('ONLINE_REGISTRATION', 1).getTime(), kst('2026-12-19 10:38').getTime());
  assert.equal(s.sent().length, 1, '월요일 작업이 늦은 것은 그대로 알린다');
  // 밀린 시트 쓰기 오류도 원래 작업의 실패다.
  const late = system();
  late.reg.context.SpreadsheetApp.flush = () => { throw new Error('쓰기 오류'); };
  assert.throws(() => late.run('REG_MAINTENANCE', '2026-12-21 08:30'), /쓰기 오류/);
  assert.equal(late.cell('REG_MAINTENANCE', 1), '');
});

test('감시가 실패해도 원래 작업은 성공하고 로그에만 남는다', () => {
  const s = system();
  s.edu.context.SpreadsheetApp.openById = () => { throw new Error('권한 없음'); };
  assert.equal(s.run('SMS_LIST', '2026-12-19 08:30').done, true);
  assert.equal(s.logs.filter(line => /감시 .* 실패: 권한 없음/.test(line)).length, 2);
});

test('알림을 보내지 못하면 알린 시각을 적지 않고 다음 날 다시 보낸다', () => {
  const s = system();
  start(s);
  s.online.context.MailApp.sendEmail = () => { throw new Error('mail down'); };
  assert.equal(s.run('ONLINE_REGISTRATION', '2026-12-21 10:38').done, true);
  assert.equal(s.cell('REG_MAINTENANCE', 2), '');
  s.online.context.MailApp.sendEmail = mail => s.online.sent.push(mail);
  s.run('ONLINE_REGISTRATION', '2026-12-22 10:38');
  assert.equal(s.sent().length, 1);
});

test('기록 탭에 쓸 수 없으면 조용히 넘어가지 않고 알림 메일로 드러난다', () => {
  const s = system();
  s.book.insertSheet = () => { throw new Error('편집 권한 없음'); };
  assert.equal(s.run('ONLINE_REGISTRATION', '2026-12-21 10:38').done, true);
  assert.equal(s.sent().length, 1);
  assert.match(s.sent()[0].body, /기록 없음/);
});

test('성공 시각을 적지 못한 프로젝트는 다른 프로젝트가 늦은 것으로 알린다', () => {
  const s = system();
  start(s);
  s.online.context.recordRunSuccess_ = () => { throw new Error('기록 실패'); };
  runWeek(s, job => job !== 'ONLINE_REGISTRATION' && job !== 'REG_MAINTENANCE');
  assert.equal(s.reg.sent.length, 1);
  assert.match(s.reg.sent[0].subject, /\| 온라인 등록 명단$/);
});

test('같은 날 온라인 등록을 다시 실행했을 때 새로 늦은 작업도 알린다', () => {
  const s = system();
  start(s);
  s.run('REG_MAINTENANCE', '2026-12-21 08:30');
  s.run('SMS_LIST', '2026-12-21 08:40');
  s.run('ONLINE_REGISTRATION', '2026-12-25 10:38');
  s.run('ONLINE_REGISTRATION', '2026-12-25 14:00');
  assert.deepEqual(s.online.sent.map(mail => mail.subject.split('| ')[1]), ['교육 출석 반영', '수료·주간 통계']);
});

test('유지관리 수신자를 정하지 않았으면 테스트 수신자에게 보낸다', () => {
  for (const route of [{state: '기존 방식', to: []}, {state: '발송 중지', to: ['old@example.invalid']}]) {
    const s = system({route});
    start(s);
    s.run('ONLINE_REGISTRATION', '2026-12-21 10:38');
    assert.deepEqual(s.sent().map(mail => mail.to), ['tester@example.invalid']);
  }
});

test('미리보기·시험 실행·상태 조회는 기록하지 않는다', () => {
  const s = system();
  s.reg.context.previewRegistrationMaintenance();
  s.reg.context.runRegistrationMaintenanceTest();
  s.edu.context.previewPendingAttendance();
  s.edu.context.runNewcomerNotificationTest();
  assert.match(s.online.context.showRunWatchStatus(), /문자공지 명단: 마지막 성공 기록 없음/);
  assert.equal(s.book.writes, 0);
  assert.equal(s.book.getSheetByName(TAB), null);
});

test('꺼 두었거나 운영 모드가 아니면 기록도 확인도 하지 않는다', () => {
  for (const [from, to] of [['active: true', 'active: false'], ["mode: 'PRODUCTION'", "mode: 'TEST'"]]) {
    for (const [file, name] of [['registration-project/등록새가족-군현황 자동 배치.gs', 'runRegistrationMaintenanceTrigger'],
      ['education-project/교육 출석 현황 업데이트.gs', 'processPendingAttendanceTrigger']]) {
      const h = load(file);
      const source = read(file);
      assert.ok(source.includes(from));
      const context = vm.createContext({...h.context, withRunWatch_: () => assert.fail('감시하면 안 된다')});
      vm.runInContext(source.replace(from, to), context);
      context.runRegistrationMaintenance_ = context.processPendingAttendance_ = () => 'ran';
      assert.equal(context[name](), from.startsWith('mode') ? 'ran' : undefined);
    }
  }
});
