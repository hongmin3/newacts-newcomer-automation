// Validates: REQ-ORGSETTINGS-006, REQ-MAIL-001, REQ-NOTI-001
// 운영 연락처 탭의 값이 교육·등록의 실제 발송 경로에 쓰이는지, 설정이 없거나 틀렸을 때
// SPEC이 정한 대로 코드 값을 쓰거나 시트를 바꾸기 전에 멈추는지 확인한다.
// 시험용 주소와 번호는 모두 가짜 값이다. 운영 값은 소스의 설정 객체에서 읽어 비교한다.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {spreadsheet} = require('./helpers/fake-sheets');

const root = path.resolve(__dirname, '..');
const read = (...parts) => fs.readFileSync(path.join(root, ...parts), 'utf8');
const exists = (...parts) => fs.existsSync(path.join(root, ...parts));

const TAB = '운영 연락처';
const HEADER = ['항목', '값', '사용', '메모'];
const SETTINGS_ID = 'settings-book';

// 세 프로젝트가 같은 읽기 코드를 쓴다.
for (const project of ['education-project', 'registration-project', 'attendance-webapp']) {
  assert.ok(exists(project, 'OpsContacts.gs'), `${project}/OpsContacts.gs가 필요합니다.`);
}
const contactsSource = read('education-project', 'OpsContacts.gs');
for (const project of ['registration-project', 'attendance-webapp']) {
  assert.equal(read(project, 'OpsContacts.gs'), contactsSource, `${project}의 OpsContacts.gs가 교육과 다릅니다.`);
}

function harness(project, {property = null, dedicatedProperty = null, rows = null, openFails = false, mailFails = false, extraBooks = {}} = {}) {
  const sent = [];
  const logs = [];
  const opened = [];
  const alerts = [];
  const books = Object.assign({}, extraBooks);
  const reads = {values: 0};
  if (property || dedicatedProperty) books[SETTINGS_ID] = spreadsheet(SETTINGS_ID, rows ? {[TAB]: rows} : {});
  const contactsTab = (property || dedicatedProperty) && rows ? books[SETTINGS_ID].getSheetByName(TAB) : null;
  if (contactsTab) {
    const getRange = contactsTab.getRange;
    contactsTab.getRange = (...args) => {
      const range = getRange(...args);
      const getValues = range.getValues;
      range.getValues = () => { reads.values++; return getValues(); };
      return range;
    };
  }
  const record = (...args) => logs.push(args.map(String).join(' '));
  const context = vm.createContext({
    console: {log: record, warn: record, error: record, info: record},
    MailApp: {sendEmail(message) {
      if (mailFails) throw new Error('Invalid email: ' + message.to);
      sent.push(message);
    }},
    PropertiesService: {getScriptProperties: () => ({
      getProperty: key => ({ORG_SETTINGS_SPREADSHEET_ID: property, OPS_CONTACTS_SPREADSHEET_ID: dedicatedProperty}[key] ?? null),
      setProperty() {}, deleteProperty() {}
    })},
    SpreadsheetApp: {
      openById(id) {
        opened.push(id);
        if (id === SETTINGS_ID && openFails) throw new Error('No item with the given ID could be found.');
        if (!books[id]) throw new Error('unexpected openById: ' + id);
        return books[id];
      },
      getUi: () => ({alert: text => alerts.push(String(text))}),
      flush() {}
    },
    LockService: {getScriptLock: () => ({tryLock: () => true, waitLock() {}, releaseLock() {}})},
    Utilities: {formatDate: date => new Date(date).toISOString().slice(0, 10)}
  });
  const files = project === 'education'
    ? [['education-project', '교육 출석 현황 업데이트.gs'], ['education-project', '문자 명단 리스트.gs']]
    : [['registration-project', '등록새가족-군현황 자동 배치.gs'], ['registration-project', '하반기 방문 관리.gs'],
      ['registration-project', 'CompletionMailScope.gs'],
      ['registration-project', '등록 새가족 새가족교육 수료현황 자동화.gs'], ['registration-project', '제목 없음.gs'],
      ['registration-project', '이전 회기 이어받기.gs']];
  const source = files.map(parts => read(...parts)).join('\n') + '\n' + contactsSource;
  vm.runInContext(source, context);
  const call = code => vm.runInContext(code, context);
  return {sent, logs, opened, alerts, call, books, reads};
}

const row = (label, value, enabled = true, memo = '') => [label, value, enabled, memo];
const fullRows = () => [
  HEADER,
  row('교육 관리자 메일', 'edu-a@example.org'),
  row('교육 관리자 메일', 'off@example.org', false),
  row('교육 관리자 메일', ''),
  row('교육 관리자 메일', ' EDU-A@example.org '),
  row('교육 관리자 메일', 'edu-b@example.org'),
  row('등록 관리자 메일', 'reg-a@example.org'),
  row('테스트 수신자', 'tester@example.org'),
  row('문자 임원 번호', '010-0000-0001'),
  row('문자 임원 번호', '01000000002'),
  ['', '', '', '']
];
const dashed = phone => String(phone).replace(/\D/g, '').replace(/^(\d{3})(\d{4})(\d{4})$/, '$1-$2-$3');

// 1. 속성이 없으면 지금과 같다(코드 값).
{
  const h = harness('education');
  const defaults = JSON.parse(h.call('JSON.stringify(EDUCATION_AUTOMATION.productionRecipients)'));
  const tester = h.call('EDUCATION_AUTOMATION.testRecipient');
  h.call(`sendEducationEmail_({subject: 's', body: 'b'})`);
  assert.deepEqual(h.sent[0].to.split(','), defaults);
  h.call(`sendEducationEmail_({subject: 's', body: 'b', forceTestRecipient: true})`);
  assert.equal(h.sent[1].to, tester);
  const phones = JSON.parse(h.call('JSON.stringify(NOTIFICATION_CONFIG.executivePhones)'));
  const html = h.call('createNotificationHtml_([], [], "기간", new Set())');
  for (const phone of phones) assert.ok(html.includes(dashed(phone)));
  assert.deepEqual(h.opened, [], '속성이 없으면 설정 파일을 열지 않습니다.');
}

// 2. 설정 탭 값이 교육 보고·테스트 메일·문자 번호에 쓰이고, 한 실행에 한 번만 읽는다.
{
  const h = harness('education', {property: SETTINGS_ID, rows: fullRows()});
  h.call(`sendEducationEmail_({subject: 's', body: 'b'})`);
  assert.deepEqual(h.sent[0].to.split(','), ['edu-a@example.org', 'edu-b@example.org']);
  h.call(`sendEducationEmail_({subject: 's', body: 'b', forceTestRecipient: true})`);
  assert.equal(h.sent[1].to, 'tester@example.org');
  assert.match(h.sent[1].subject, /^\[TEST\] /);
  const html = h.call('createNotificationHtml_([], [], "기간", new Set())');
  assert.ok(html.includes('010-0000-0001') && html.includes('010-0000-0002'));
  const filtered = h.call('createNotificationHtml_([], [], "기간", new Set(["01000000001"]))');
  assert.ok(!filtered.includes('010-0000-0001') && filtered.includes('010-0000-0002'));
  const defaultPhones = JSON.parse(h.call('JSON.stringify(NOTIFICATION_CONFIG.executivePhones)'));
  for (const phone of defaultPhones) assert.ok(!html.includes(dashed(phone)), '설정 탭이 있으면 코드의 임원 번호를 쓰지 않습니다.');
  assert.match(h.call('describeEducationRecipients_(false)'), /2명/);
  assert.deepEqual(h.opened, [SETTINGS_ID], '한 실행 안에서는 설정 파일을 한 번만 엽니다.');
  assert.equal(h.reads.values, 1, '한 실행 안에서는 탭 값을 한 번만 읽습니다.');
  for (const line of h.logs) assert.doesNotMatch(line, /@example\.org|010-0000/);
}

// 연락처 전용 연결이 기존 군·팀의 파일 참조를 덮어쓰지 않고 우선한다.
{
  const h = harness('education', {
    property: 'different-org-book',
    dedicatedProperty: SETTINGS_ID,
    rows: fullRows()
  });
  h.call("sendEducationEmail_({subject: 's', body: 'b'})");
  assert.deepEqual(h.opened, [SETTINGS_ID]);
  assert.equal(h.sent[0].to.split(',').length, 2);
  const invalid = harness('education', {property: SETTINGS_ID, dedicatedProperty: '  ', rows: fullRows()});
  assert.throws(() => invalid.call("educationContacts_()"), /OPS_CONTACTS_SPREADSHEET_ID/);
  assert.deepEqual(invalid.opened, []);
}

// 2-1. 국제 도메인의 영문 표기(xn--)와 길이 한도 안의 주소는 받는다.
{
  const h = harness('education', {property: SETTINGS_ID, rows: [HEADER,
    row('교육 관리자 메일', 'idn@example.xn--3e0b707e'),
    row('교육 관리자 메일', 'a'.repeat(64) + '@' + 'c'.repeat(63) + '.org')]});
  h.call(`sendEducationEmail_({subject: 's', body: 'b'})`);
  assert.equal(h.sent[0].to.split(',').length, 2);
}

// 3. 한 항목에 사용 중인 값이 없으면 그 항목만 코드 값을 쓴다.
{
  const h = harness('education', {property: SETTINGS_ID, rows: [HEADER, row('테스트 수신자', 'tester@example.org'), row('교육 관리자 메일', 'x@example.org', false)]});
  const defaults = JSON.parse(h.call('JSON.stringify(EDUCATION_AUTOMATION.productionRecipients)'));
  h.call(`sendEducationEmail_({subject: 's', body: 'b'})`);
  assert.deepEqual(h.sent[0].to.split(','), defaults);
  h.call(`sendEducationEmail_({subject: 's', body: 'b', forceTestRecipient: true})`);
  assert.equal(h.sent[1].to, 'tester@example.org');
}

// 4. 형식 오류·파일 문제는 멈추고, 오류 문구에 값을 쓰지 않는다.
const failures = [
  ['파일 열기 실패', {openFails: true, rows: fullRows()}, /운영 연락처/],
  ['탭 없음', {rows: null}, /운영 연락처/],
  ['머리글 다름', {rows: [['항목', '메일', '사용', '메모'], row('테스트 수신자', 'tester@example.org')]}, /머리글/],
  ['알 수 없는 항목', {rows: [HEADER, row('회계 담당자', 'secret-x@example.org')]}, /2행/],
  ['메일 형식 오류', {rows: [HEADER, row('교육 관리자 메일', 'secret-y@example'), row('테스트 수신자', 't@example.org')]}, /2행/],
  ['메일 두 개를 한 칸에', {rows: [HEADER, row('교육 관리자 메일', 'a@example.org, secret-z@example.org')]}, /2행/],
  ['번호 형식 오류', {rows: [HEADER, row('테스트 수신자', 't@example.org'), row('문자 임원 번호', '02-1234-5678')]}, /3행/],
  ['테스트 수신자 둘', {rows: [HEADER, row('테스트 수신자', 'secret-a@example.org'), row('테스트 수신자', 'secret-b@example.org')]}, /테스트 수신자/],
  ['연속된 점', {rows: [HEADER, row('교육 관리자 메일', 'secret..c@example.org')]}, /2행/],
  ['점으로 시작', {rows: [HEADER, row('교육 관리자 메일', '.secret@example.org')]}, /2행/],
  ['도메인 밑줄', {rows: [HEADER, row('교육 관리자 메일', 'secret@exa_mple.org')]}, /2행/],
  ['도메인 하이픈 시작', {rows: [HEADER, row('교육 관리자 메일', 'secret@-example.org')]}, /2행/],
  ['로컬 부분 65자', {rows: [HEADER, row('교육 관리자 메일', 'secret' + 'a'.repeat(59) + '@example.org')]}, /2행/],
  ['도메인 라벨 64자', {rows: [HEADER, row('교육 관리자 메일', 'secret@' + 'b'.repeat(64) + '.org')]}, /2행/],
  ['빈 연결 값', {property: '  ', rows: fullRows()}, /ORG_SETTINGS_SPREADSHEET_ID/]
];
for (const [name, options, pattern] of failures) {
  const h = harness('education', Object.assign({property: SETTINGS_ID}, options));
  let message = '';
  try {
    h.call(`sendEducationEmail_({subject: 's', body: 'b'})`);
  } catch (error) {
    message = String(error.message || error);
  }
  if (options.property !== undefined) assert.deepEqual(h.opened, [], `${name}: 파일을 열지 않습니다.`);
  assert.ok(message, `${name}: 멈춰야 합니다.`);
  assert.match(message, pattern, `${name}: ${message}`);
  assert.doesNotMatch(message, /secret|@example|1234/, `${name}: 오류 문구에 값을 쓰지 않습니다.`);
  assert.equal(h.sent.length, 0, `${name}: 메일을 보내지 않습니다.`);
}

// 5. 메일을 보내는 교육 실행은 시트를 열기 전에 멈춘다.
{
  const h = harness('education', {property: SETTINGS_ID, rows: [HEADER, row('교육 관리자 메일', 'bad-address')]});
  assert.throws(() => h.call('processPendingAttendance_({dryRun: false, sendEmail: true})'), /운영 연락처/);
  assert.deepEqual(h.opened, [SETTINGS_ID], '교육 파일을 열기 전에 멈춥니다.');
  const n = harness('education', {property: SETTINGS_ID, rows: [HEADER, row('문자 임원 번호', '12')]});
  assert.throws(() => n.call('sendNewcomerNotifications_({})'), /운영 연락처/);
  assert.deepEqual(n.opened, [SETTINGS_ID], '문자공지도 명단을 읽기 전에 멈춥니다.');
  const t = harness('education', {property: SETTINGS_ID, rows: [HEADER, row('교육 관리자 메일', 'bad-address')]});
  assert.throws(() => t.call('processAttendanceForLastSunday_({dryRun: true, sendEmail: true, forceTestRecipient: true})'), /운영 연락처/);
  assert.deepEqual(t.opened, [SETTINGS_ID], '승인 테스트 실행도 교육 파일을 읽기 전에 멈춥니다.');
}

// 5-1. 메일 서비스 오류 문구에 주소가 있어도 밖으로 내보내지 않는다.
for (const project of ['education', 'registration']) {
  for (const address of ['edu-a@example.org', "o'secret'@example.org"]) {
    const h = harness(project, {property: SETTINGS_ID, rows: fullRows(), mailFails: true});
    const send = project === 'education' ? 'sendEducationEmail_' : 'sendRegistrationEmail_';
    let message = '';
    try { h.call(`${send}({recipients: [${JSON.stringify(address)}], subject: 's', body: 'b'})`); }
    catch (error) { message = String(error.message || error); }
    assert.match(message, /메일 발송/, `${project}: 발송 실패를 알립니다.`);
    assert.doesNotMatch(message, /@example|secret/, `${project}: 오류 문구에 주소를 쓰지 않습니다.`);
  }
}

// 6. 등록: 유지관리 결과 메일과 수료 보고 전체 메일, 시트 변경 전 멈춤.
{
  const regDefaults = harness('registration');
  const adminDefaults = JSON.parse(regDefaults.call('JSON.stringify(REGISTRATION_AUTOMATION.productionAdminRecipients)'));
  regDefaults.call(`sendRegistrationEmail_({recipients: registrationAdminRecipients_(), subject: 's', body: 'b'})`);
  assert.deepEqual(regDefaults.sent[0].to.split(','), adminDefaults);
  assert.deepEqual(regDefaults.opened, []);

  const registrationId = regDefaults.call('REGISTRATION_AUTOMATION.registrationSpreadsheetId');
  const completionSheet = regDefaults.call('REGISTRATION_AUTOMATION.completionSheetName');
  const registrationBook = spreadsheet(registrationId, {[completionSheet]: [Array(15).fill('머리글')]});
  const h = harness('registration', {property: SETTINGS_ID, rows: fullRows(), extraBooks: {[registrationId]: registrationBook}});
  h.call(`buildAndSendWeeklyReports_({sendEmail: true, forceTestRecipient: false,
    syncResult: {discrepancies: [], ambiguous: [], unmatched: []}, label: '시험'})`);
  assert.equal(h.sent.length, 1);
  assert.equal(h.sent[0].to, 'reg-a@example.org');
  h.call(`sendRegistrationEmail_({recipients: [registrationTestRecipient_()], subject: 's', body: 'b'})`);
  assert.equal(h.sent[1].to, 'tester@example.org');
  h.call(`sendRegistrationEmail_({recipients: ['x@example.org'], subject: 's', body: 'b', forceTestRecipient: true})`);
  assert.equal(h.sent[2].to, 'tester@example.org');
  assert.equal(h.opened.filter(id => id === SETTINGS_ID).length, 1);

  assert.doesNotMatch(read('registration-project', '등록새가족-군현황 자동 배치.gs'),
    /recipients:\s*\[REGISTRATION_AUTOMATION\.testRecipient\]/,
    '유지관리 결과 메일은 설정 탭의 테스트 수신자를 따릅니다.');
  assert.doesNotMatch(read('registration-project', '등록 새가족 새가족교육 수료현황 자동화.gs'),
    /recipients:\s*REGISTRATION_AUTOMATION\.productionAdminRecipients/,
    '수료 보고 전체 메일은 설정 탭의 등록 관리자를 따릅니다.');

  const bad = harness('registration', {property: SETTINGS_ID, rows: [HEADER, row('등록 관리자 메일', 'nope')]});
  assert.throws(() => bad.call(`runRegistrationMaintenance_({dryRun: false, sendEmail: true, label: 'x'})`), /운영 연락처/);
  assert.deepEqual(bad.opened, [SETTINGS_ID], '등록 파일을 바꾸기 전에 멈춥니다.');
  const badWeekly = harness('registration', {property: SETTINGS_ID, rows: [HEADER, row('등록 관리자 메일', 'nope')]});
  assert.throws(() => badWeekly.call(`buildAndSendWeeklyReports_({sendEmail: true, forceTestRecipient: false,
    syncResult: {discrepancies: [], ambiguous: [], unmatched: []}, label: 'x'})`), /운영 연락처/);
  assert.deepEqual(badWeekly.opened, [SETTINGS_ID], '수동 보고도 수료현황을 읽기 전에 연락처를 확인합니다.');
  const badReport = harness('registration', {property: SETTINGS_ID, rows: [HEADER, row('등록 관리자 메일', 'nope')]});
  assert.throws(() => badReport.call(`runRegistrationReporting_({dryRun: false, sendEmail: true, label: 'x'})`), /운영 연락처/);
  assert.deepEqual(badReport.opened, [SETTINGS_ID], '수료현황을 바꾸기 전에 멈춥니다.');
}

// 7. 연락처 확인은 출처와 개수만 실행 로그에 남기고 값은 남기지 않는다.
{
  const e = harness('education', {property: SETTINGS_ID, rows: fullRows()});
  const text = e.call('showEducationContacts()');
  assert.match(text, /교육 관리자 메일[^\n]*설정 탭[^\n]*2/);
  assert.match(text, /문자 임원 번호[^\n]*설정 탭[^\n]*2/);
  assert.ok(e.logs.some(line => line.includes('교육 관리자 메일')));
  for (const line of e.logs.concat(text)) assert.doesNotMatch(line, /@example|010-0000/);
  assert.equal(e.sent.length, 0);
  const r = harness('registration', {property: SETTINGS_ID, rows: [HEADER, row('테스트 수신자', 'tester@example.org')]});
  const summary = r.call('showRegistrationContacts()');
  assert.match(summary, /등록 관리자 메일[^\n]*코드 값/);
  assert.match(summary, /테스트 수신자[^\n]*설정 탭[^\n]*1/);
  for (const line of r.logs.concat(summary)) assert.doesNotMatch(line, /@example/);
}

console.log('운영 연락처 탭 읽기·코드 값 사용·멈춤·발송 경로 검사 통과');
