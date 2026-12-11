const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { load, spreadsheet } = require('./helpers/fake-sheets');
const { legacy2026 } = require('./helpers/visitor-2026');

const educationFile = 'education-project/교육 출석 현황 업데이트.gs';
const maintenanceFile = 'registration-project/등록새가족-군현황 자동 배치.gs';
const cutoff = new Date('2026-11-15T00:00:00+09:00').getTime();
const previous = {
  id: 'previous', groups: [{ key: '석', label: '석군', recipient: 'retired@example.test', teams: ['이전팀'] }]
};
const current = {
  id: 'current', effectiveAt: new Date(cutoff), groups: [
    { id: 'spring', key: '새군', label: '새봄군', recipient: 'spring@example.test', teams: ['봄팀'] },
    { key: '조', label: '조군', recipient: 'jo@example.test', teams: ['조팀'] }
  ]
};
const renamed = {
  ...current,
  id: 'renamed',
  effectiveAt: new Date('2026-11-23T00:00:00+09:00'),
  groups: [{ ...current.groups[0], key: '봄', label: '다음계절군', aliases: ['새군', '새봄군'] }, current.groups[1]]
};

function useLatestVersion(context, version) {
  const originalReader = context.readOrgConfiguration_;
  context.readOrgConfiguration_ = date => date == null || Number(date) >= Number(version.effectiveAt) ?
    version : originalReader(date);
}

function wireConfiguration(context) {
  vm.runInContext(fs.readFileSync(path.resolve(__dirname, '../attendance-webapp/OrgConfig.gs'), 'utf8'), context);
  context.readOrgConfiguration_ = date => date != null && Number(date) < cutoff ? previous : current;
}

function makeMasterRow(week1, week2, group = '석', team = '이전팀') {
  return [1, '4', group, team, '예시이름', '여', '010-0000-0001', week1, week2, '', '', '', '원래 메모'];
}

function sourceRow(source, date, week, group, team, name = '예시이름') {
  return { sourceRow: source, timestampMs: new Date(date).getTime(), values: [date, '', week + '주차', '', name, '010-0000-0001', '여', '', group, team] };
}

function education(rows, priorRows = []) {
  const app = load(educationFile);
  wireConfiguration(app.context);
  const book = spreadsheet('current', { '교육 출석 현황': [['번호'], ...rows] });
  const oldBook = spreadsheet('archive', { '교육 출석 현황': [['번호'], ...priorRows] });
  const currentId = app.evaluate('EDUCATION_AUTOMATION.masterSpreadsheetId');
  app.context.SpreadsheetApp.openById = id => {
    if (id === currentId) return book;
    assert.equal(id, 'archive');
    return oldBook;
  };
  if (priorRows.length) app.properties.set('ORG_PREVIOUS_EDUCATION_SPREADSHEET_ID', 'archive');
  return { app, book, oldBook, sheet: book.getSheetByName('교육 출석 현황') };
}

// Validates: REQ-ORGSETTINGS-007.
{
  const { app, sheet } = education([]);
  const next = {...renamed, groups: [{...renamed.groups[0], teamServices: {'봄팀': 5}}, renamed.groups[1]]};
  useLatestVersion(app.context, next);
  const before = sourceRow(3, new Date(2026, 10, 22, 12).toISOString(), 1, '새봄군', '봄팀');
  const after = sourceRow(4, new Date(2026, 10, 29, 12).toISOString(), 1, '다음계절군', '봄팀', '다른사람');
  after.values[5] = '010-0000-0002';
  app.context.processAttendanceRows_([before, after], {dryRun: false});
  const recordedService = name => sheet.rows.find(row => row[4] === name)[1];
  assert.equal(recordedService('예시이름'), 4);
  assert.equal(recordedService('다른사람'), 5);
  assert.equal(app.context.processAttendanceRows_([before, after], {dryRun: false}).added, 0);
  assert.equal(recordedService('예시이름'), 4);
}

// Validates: REQ-ORGSETTINGS-003, REQ-ORGSETTINGS-004
{
  const { app, book, sheet } = education([makeMasterRow('2026-11-01', '2026-11-08')]);
  const third = sourceRow(5, '2026-11-22T04:00:00Z', 3, '새봄군', '봄팀(새봄군)');
  const applied = app.context.processAttendanceRows_([third], { dryRun: false });
  assert.equal(applied.updated, 1);
  assert.deepEqual(sheet.rows[1].slice(2, 4), ['새군', '봄팀']);
  assert.deepEqual(sheet.rows[1].slice(7, 10), ['2026-11-01', '2026-11-08', '2026-11-22']);
  const history = book.getSheetByName('교육 소속 변경 이력');
  assert.ok(history?.isSheetHidden());
  assert.match(JSON.stringify(history.rows[1]), /이전팀.*봄팀/);
  app.context.processAttendanceRows_([sourceRow(6, '2026-11-23T04:00:00Z', 3, '조군', '조팀')], { dryRun: false });
  assert.deepEqual(sheet.rows[1].slice(2, 4), ['새군', '봄팀']);
  assert.equal(history.rows.length, 2);
  assert.equal(sheet.rows[1][12], '원래 메모');
}

{
  const { app, sheet } = education([makeMasterRow('2026-11-01', '')]);
  const applied = app.context.processAttendanceRows_([
    sourceRow(3, '2026-11-08T04:00:00Z', 2, '석군', '이전팀'),
    sourceRow(4, '2026-11-22T04:00:00Z', 3, '새봄군', '봄팀(조군)')
  ], { dryRun: false });
  assert.equal(applied.updated, 2);
  assert.equal(applied.review.length, 1);
  assert.deepEqual(sheet.rows[1].slice(2, 4), ['석', '이전팀']);
  assert.deepEqual(sheet.rows[1].slice(7, 10), ['2026-11-01', '2026-11-08', '2026-11-22']);
}

{
  const old = makeMasterRow('2026-11-01', '2026-11-08');
  const { app, oldBook, sheet } = education([], [old]);
  const third = sourceRow(9, '2026-11-22T04:00:00Z', 3, '새봄군', '봄팀(새봄군)');
  const applied = app.context.processAttendanceRows_([third], { dryRun: false });
  assert.equal(applied.added, 1);
  assert.deepEqual(sheet.rows[1].slice(2, 4), ['새군', '봄팀']);
  assert.deepEqual(sheet.rows[1].slice(7, 10), ['2026-11-01', '2026-11-08', '2026-11-22']);
  assert.equal(sheet.rows[1][12], '');
  assert.equal(oldBook.writes, 0);
}

{
  const { app, sheet } = education([], [makeMasterRow('', '2026. 11. 8')]);
  const third = sourceRow(9, '2026-11-22T04:00:00Z', 3, '새봄군', '봄팀(새봄군)');
  const result = app.context.processAttendanceRows_([third], { dryRun: false });
  assert.equal(result.added, 1);
  assert.deepEqual(sheet.rows[1].slice(7, 10), ['', '2026. 11. 8', '2026-11-22']);
}

{
  const { app, sheet } = education([makeMasterRow('2026-11-01', '')]);
  const result = app.context.processAttendanceRows_([
    sourceRow(4, '2026-11-22T04:00:00Z', 2, '새봄군', '봄팀', '다른이름')
  ], { dryRun: false });
  assert.equal(result.review.length, 1);
  assert.equal(sheet.rows[1][8], '');
}

{
  const { app, book, sheet } = education([makeMasterRow('2026-11-01', '2026-11-08')]);
  const response = sourceRow(11, '2026-11-22T04:00:00Z', 3, '새봄군', '봄팀(새봄군)');
  book.fail = action => {
    if (action.name === '교육 출석 현황' && action.phase === 'before') throw new Error('테스트 중단');
  };
  assert.throws(() => app.context.queueEducationBatch_([response], response.timestampMs, { sendEmail: false }), /테스트 중단/);
  assert.equal(book.getSheetByName('교육 소속 변경 이력').rows.length, 2);
  assert.equal(sheet.rows[1][9], '');
  book.fail = null;
  app.context.recoverEducationBatches_({ sendEmail: false });
  assert.deepEqual(sheet.rows[1].slice(2, 4), ['새군', '봄팀']);
  assert.equal(sheet.rows[1][9], '2026-11-22');
  assert.equal(book.getSheetByName('교육 소속 변경 이력').rows.length, 2);
}

{
  const { app, book, sheet } = education([makeMasterRow('2026-11-01', '2026-11-08')]);
  const response = sourceRow(12, '2026-11-22T04:00:00Z', 3, '새봄군', '봄팀(조군)');
  const result = app.context.queueEducationBatch_([response], response.timestampMs, { sendEmail: false });
  assert.equal(result.updated, 1);
  assert.equal(result.review.length, 1);
  assert.equal(book.getSheetByName('교육 검토 목록').rows[1][1], 'OPEN');
  assert.equal(sheet.rows[1][9], '2026-11-22');
  assert.deepEqual(sheet.rows[1].slice(2, 4), ['석', '이전팀']);
}

function registration() {
  const app = load(maintenanceFile);
  for (const file of ['CompletionMailScope.gs', '이전 회기 이어받기.gs', '등록 새가족 새가족교육 수료현황 자동화.gs', '하반기 방문 관리.gs', '제목 없음.gs']) {
    vm.runInContext(legacy2026(fs.readFileSync(path.resolve(__dirname, '..', 'registration-project', file), 'utf8')), app.context);
  }
  app.context.Utilities.formatDate = (date, tz, format) => {
    const [year, month, day] = new Intl.DateTimeFormat('sv-SE', {timeZone: tz}).format(new Date(date)).split('-');
    return format === 'M/d' ? Number(month) + '/' + Number(day) : [year, month, day].join('-');
  };
  wireConfiguration(app.context);
  return app;
}

function registered(group, name, team = '봄팀') {
  return [1, '5/10', 4, group, team, name, '', '', '', '010-0000-0001', '', '', '', ''];
}

// Validates: REQ-ORGSETTINGS-007.
{
  const app = registration();
  app.context.readOrgConfiguration_ = date => {
    const initial = {...current, groups: [{...current.groups[0], teamServices: {'봄팀': 5}}, current.groups[1]]};
    const later = {...renamed, groups: [{...renamed.groups[0], teamServices: {'봄팀': 4}}, renamed.groups[1]]};
    if (date == null || Number(date) >= Number(later.effectiveAt)) return later;
    return Number(date) >= cutoff ? initial : previous;
  };
  const newRow = registered('새군', '예시이름');
  newRow[1] = '2026-11-16T00:00:00+09:00';
  newRow[2] = '';
  const book = spreadsheet('registration', {'등록 새가족': [['번호'], newRow]});
  const attendance = spreadsheet('attendance', {'설문지 응답 시트1': [['날짜'],
    sourceRow(2, '2026-11-22T04:00:00Z', 1, '새봄군', '봄팀').values]});
  app.context.getRegistrationSpreadsheet_ = () => book;
  app.context.SpreadsheetApp.openById = () => attendance;
  app.context.SpreadsheetApp.flush = () => {};
  const state = {};
  app.context.PropertiesService.getScriptProperties = () => ({
    getProperties: () => state,
    setProperties: values => Object.assign(state, values)
  });
  const run = dryRun => app.context.reconcileRegistrationWithLatestAttendance_({dryRun});
  const target = book.getSheetByName('등록 새가족');
  const servicePreview = run(true).changes.find(change => change.field === '예배');
  assert.equal(servicePreview.after, 5, '처리 시점의 4부 대신 등록 시점의 5부를 쓴다');
  assert.equal(target.getRange(2, 3).getValue(), '', '미리보기는 값을 쓰지 않는다');
  target.getRange(2, 3).setValue(4);
  assert.equal(run(true).changes.some(change => change.field === '예배'), false, '수동 입력값을 보존한다');
  target.getRange(2, 3).setValue('');
  assert.equal(run(false).changes.find(change => change.field === '예배').after, 5);
  assert.equal(target.getRange(2, 3).getValue(), 5);
  assert.equal(run(false).changes.length, 0);
  target.getRange(2, 3).setValue(4);
  assert.equal(run(false).protected.find(item => item.field === '예배').currentValue, '4');
  assert.equal(target.getRange(2, 3).getValue(), 4);
}

function completion(group, name, team = '봄팀') {
  return [4, group, team, '', name, '', '010-0000-0001', '5/10', '', '', '', ''];
}

// Validates: REQ-REPORT-001.
{
  const app = registration();
  app.context.Date = class extends Date {
    constructor(...parts) {
      super(...(parts.length ? parts : ['2027-01-04T03:00:00Z']));
    }
  };
  app.context.readOrgConfiguration_ = () => null;
  const people = [
    ['이전수료', '가팀', '', new Date('2026-12-19T14:59:59Z')],
    ['경계수료', '나팀', '', new Date('2026-12-19T15:00:00Z')],
    ['연초수료', '가팀', '', '2027-01-03'],
    ['이전월일', '가팀', '', '12/19'],
    ['경계월일', '나팀', '', '12/20'],
    ['연초월일', '가팀', '', '1/3'],
    ['날짜오류', '가팀', '', '2027-02-30'],
    ['숫자오류', '가팀', '', 0],
    ['논리값오류', '가팀', '', false],
    ['집중교육수료', '가팀', 'O', '4분기 집중교육'],
    ['진행나', '나팀', '2026-12-06', ''],
    ['진행가첫째', '가팀', '2026-12-06', ''],
    ['진행가둘째', '가팀', '2026-12-13', ''],
    ['미시작나', '나팀', '', ''],
    ['미시작미배정', '', '', ''],
    ['미시작가', '가팀', '', '']
  ];
  const phone = index => '010000000' + String(index + 1).padStart(2, '0');
  const registrationRows = people.map(([name, team], index) =>
    [index + 1, '2026-12-06', 4, '신', team, name, '', '', '', phone(index)]);
  const attendanceRows = people.map(([name, team, week1, week4], index) =>
    [index + 1, 4, '신', team, name, '', phone(index), week1, '', '', week4]);
  const completionSheet = '새가족교육 수료현황';
  const book = spreadsheet('registration', {
    '등록 새가족': [['번호'], ...registrationRows],
    [completionSheet]: [['번호'], completion('신', '이전시트값')]
  });
  const previousBook = spreadsheet('previous', {
    '등록 새가족': [['번호']], [completionSheet]: [['번호']]
  });
  const educationBook = spreadsheet('education', { '교육 출석 현황': [['번호'], ...attendanceRows] });
  const educationId = app.evaluate('REGISTRATION_AUTOMATION.educationSpreadsheetId');
  app.context.getRegistrationSpreadsheet_ = () => book;
  app.context.SpreadsheetApp.openById = id => id === educationId ? educationBook : previousBook;
  const stats = result => {
    const { registered, participated, completed, inProgress, notStarted, undatedCompletions } = result;
    return { registered, participated, completed, inProgress, notStarted, undatedCompletions };
  };
  const expected = { registered: 10, participated: 7, completed: 4, inProgress: 3, notStarted: 3, undatedCompletions: 4 };
  const preview = app.context.previewRegistrationReporting();
  assert.deepEqual(stats(preview.report.total), expected, '미리보기는 새 계산 결과에서 한국 날짜 기준으로 수료를 센다');
  assert.deepEqual(stats(preview.report.byGroup['신']), expected, '전체와 군별 기준이 같다');
  assert.deepEqual(Array.from(preview.report.byGroup['신'].members.completed, person => person.relevantDate),
    ['2027-01-03', '2027-01-03', '2026-12-20', '2026-12-20']);
  assert.equal(book.writes, 0);
  assert.equal(app.sent.length, 0);
  assert.equal(book.getSheetByName(completionSheet).rows[1][4], '이전시트값');

  const testReport = app.context.runRegistrationReportingTest();
  assert.deepEqual(stats(testReport.report.total), expected);
  assert.equal(book.writes, 0);
  assert.equal(app.sent.length, 1);
  assert.match(app.sent[0].subject, /^\[TEST\]/);
  assert.equal(app.sent[0].to, app.context.registrationTestRecipient_());

  const scheduled = app.context.runRegistrationReportingTrigger();
  assert.deepEqual(stats(scheduled.report.total), expected);
  const sheet = book.getSheetByName(completionSheet);
  assert.deepEqual(sheet.rows.slice(1).map(row => row[4]), people.map(person => person[0]));
  assert.deepEqual(sheet.rows.slice(1).map(row => row[11]), people.map(person => person[3]));
  const groupMail = app.sent.find(message => message.subject.includes('신군 새가족교육 수료 통계'));
  assert.match(groupMail.body, /수료: 4명/);
  assert.match(groupMail.body, /수료일 확인 필요: 4명/);
  assert.match(groupMail.body, /수료율: 40\.0%/);
  assert.match(groupMail.htmlBody, /연초수료[\s\S]*경계수료/);
  assert.match(groupMail.htmlBody, /진행가첫째[\s\S]*진행가둘째[\s\S]*진행나/);
  assert.match(groupMail.htmlBody, /미시작가[\s\S]*미시작나[\s\S]*미시작미배정/);
  assert.doesNotMatch(groupMail.htmlBody, /이전수료|이전월일|날짜오류|집중교육수료|이전시트값/);
  const writes = book.writes;
  assert.deepEqual(stats(app.context.sendWeeklyReports().total), expected);
  assert.equal(book.writes, writes, '수동 메일은 기존 수료현황에서 읽기만 한다');
}

// Validates: REQ-ORGSETTINGS-004
// 2026에 등록한 사람의 군 글자가 새 편성에서 다른 뜻이어도 팀 이름으로 새 군에 묶는다.
{
  const app = registration();
  const row = (group, team, name) => [4, group, team, '', name, '', '010-0000-0001', '5/10', '', '', '', ''];
  const book = spreadsheet('registration', {
    '등록 새가족': [['번호']],
    '등록 새가족 군 현황': [['날짜']],
    '새가족교육 수료현황': [['예배'],
      row('조', '봄팀', '옛조군사람'), row('조', '봄팀', '옛조군사람둘'), row('새군', '조팀', '글자반대사람'), row('새군', '없는팀', '팀모름사람'), row('석', '없는팀', '미배정사람'), []]
  });
  app.context.getRegistrationSpreadsheet_ = () => book;
  const result = app.context.buildAndSendWeeklyReports_({
    syncResult: { discrepancies: [], ambiguous: [], unmatched: [] }, sendEmail: false, label: '검증'
  });
  assert.equal(result.byGroup['새군'].registered, 3, '옛 조군 글자라도 봄팀이면 새군, 팀을 못 찾으면 글자를 따른다');
  assert.equal(result.byGroup['조'].registered, 1, '새군 글자라도 조팀이면 조');
  assert.equal(result.byGroup['미배정'].registered, 1, '팀도 글자도 못 찾으면 미배정');
}

// Validates: REQ-ORGSETTINGS-001
// 군·팀 설정이 아직 적용되지 않은 동안: 기존 담당자가 있는 군(신)에는 군별 보고가 가고, 2027에 없는 군(조)에는 가지 않는다.
{
  const app = registration();
  app.context.readOrgConfiguration_ = () => null;
  const book = spreadsheet('registration', {
    '등록 새가족': [['번호']],
    '등록 새가족 군 현황': [['날짜']],
    '새가족교육 수료현황': [['예배'], completion('신', '옛신군사람'), completion('조', '옛조군사람'), []]
  });
  app.context.getRegistrationSpreadsheet_ = () => book;
  const result = app.context.buildAndSendWeeklyReports_({
    syncResult: { discrepancies: [], ambiguous: [], unmatched: [] }, sendEmail: true, label: '검증'
  });
  assert.equal(app.sent.length, 2, '관리자 전체 보고와 신군 보고');
  assert.equal(app.sent[1].to, app.evaluate("REGISTRATION_AUTOMATION.groupRecipients['신']"));
  assert.deepEqual(Array.from(result.noRecipient), ['조군']);
}

// Validates: REQ-ORGSETTINGS-001, REQ-ORGSETTINGS-004
// 설정에서 메일을 비운 군은 2026에도 있던 군이면 기존 담당자 메일을 이어받는다. 설정에 적은 메일은 그대로 쓴다.
{
  const app = registration();
  const carried = { ...current, groups: [
    { key: '신', label: '신군', recipient: '', teams: ['봄팀'] },
    { key: '예', label: '예군', recipient: '', teams: ['예팀'] },
    { key: '임', label: '임군', recipient: 'new-leader@example.test', teams: ['임팀'] }
  ] };
  app.context.readOrgConfiguration_ = () => carried;
  const book = spreadsheet('registration', {
    '등록 새가족': [['번호']],
    '등록 새가족 군 현황': [['날짜']],
    '새가족교육 수료현황': [['예배'], completion('신', '이어받는사람', '봄팀'), completion('예', '새군사람', '예팀'), completion('임', '직접입력사람', '임팀'), []]
  });
  app.context.getRegistrationSpreadsheet_ = () => book;
  const result = app.context.buildAndSendWeeklyReports_({
    syncResult: { discrepancies: [], ambiguous: [], unmatched: [] }, sendEmail: true, label: '검증'
  });
  const groupMails = app.sent.filter(message => /군 새가족교육 수료 통계/.test(message.subject));
  // 군과 수신자를 짝으로 확인한다(두 주소가 서로 바뀌어도 잡힌다).
  const mailTo = label => (groupMails.find(message => message.subject.includes(label + ' 새가족교육')) || {}).to;
  assert.equal(groupMails.length, 2);
  assert.equal(mailTo('신군'), app.evaluate("REGISTRATION_AUTOMATION.groupRecipients['신']"));
  assert.equal(mailTo('임군'), 'new-leader@example.test');
  assert.deepEqual(Array.from(result.noRecipient), ['예군'], '2026에 없던 새 군은 설정에 메일을 넣기 전까지 보내지 않는다');
}

// Validates: REQ-ORGSETTINGS-001
// 미리보기(메일을 보내지 않는 실행)에서도 보고를 받지 못할 군이 결과에 나온다.
{
  const app = registration();
  const preview = { ...current, groups: [{ key: '예', label: '예군', recipient: '', teams: ['예팀'] }] };
  app.context.readOrgConfiguration_ = () => preview;
  const book = spreadsheet('registration', {
    '등록 새가족': [['번호']],
    '등록 새가족 군 현황': [['날짜']],
    '새가족교육 수료현황': [['예배'], completion('예', '미리보기사람', '예팀'), []]
  });
  app.context.getRegistrationSpreadsheet_ = () => book;
  const result = app.context.buildAndSendWeeklyReports_({
    syncResult: { discrepancies: [], ambiguous: [], unmatched: [] }, sendEmail: false, label: '검증'
  });
  assert.deepEqual(Array.from(result.noRecipient), ['예군']);
  assert.equal(app.sent.length, 0);
}

// Validates: REQ-ORGSETTINGS-001, REQ-ORGSETTINGS-004
// 담당자 메일이 없는 군은 보고를 건너뛰고, 메일이 있는 군과 전체 보고는 그대로 나간다.
{
  const app = registration();
  const noMail = { ...current, groups: [{ ...current.groups[0], recipient: '' }, current.groups[1]] };
  app.context.readOrgConfiguration_ = () => noMail;
  const book = spreadsheet('registration', {
    '등록 새가족': [['번호'], registered('새봄군', '새 이름'), registered('조군', '조 이름')],
    '등록 새가족 군 현황': [['날짜']],
    '새가족교육 수료현황': [['예배'], completion('새군', '새 이름'), [4, '조', '조팀', '', '조 이름', '', '010-0000-0001', '5/10', '', '', '', ''], []]
  });
  app.context.getRegistrationSpreadsheet_ = () => book;
  app.context.updateNewFamilyStatus_({ dryRun: true });
  const result = app.context.buildAndSendWeeklyReports_({
    syncResult: { discrepancies: [], ambiguous: [], unmatched: [] }, sendEmail: true, label: '검증'
  });
  const groupMails = app.sent.filter(message => /군 새가족교육 수료 통계/.test(message.subject));
  assert.equal(groupMails.length, 1, '메일이 있는 군만 받는다');
  assert.equal(groupMails[0].to, 'jo@example.test');
  assert.ok(app.sent.every(message => message.to), '수신자가 빈 메일은 만들지 않는다');
  assert.deepEqual(Array.from(result.noRecipient), ['새봄군']);
}

// Validates: REQ-ORGSETTINGS-004
{
  const app = registration();
  const book = spreadsheet('registration', {
    '등록 새가족': [['번호'], registered('새봄군', '새 이름'), registered('석', '이전 이름', '이전팀')],
    '등록 새가족 군 현황': [['날짜']],
    '새가족교육 수료현황': [['예배'], completion('새군', '새 이름'), completion('석', '이전 이름', '이전팀'), completion('새봄군 미확정', '비슷한 이름', '이전팀'), []]
  });
  app.context.getRegistrationSpreadsheet_ = () => book;
  const dashboard = app.context.updateNewFamilyStatus_({ dryRun: true });
  assert.equal(dashboard.processed, 2);
  assert.equal(dashboard.unassigned, 1);
  assert.equal(dashboard.attention[0].name, '이전 이름');
  assert.equal(dashboard.verification.matched, true);
  const result = app.context.buildAndSendWeeklyReports_({
    syncResult: { discrepancies: [], ambiguous: [], unmatched: [] }, sendEmail: true, label: '검증'
  });
  assert.equal(result.total.registered, 3);
  assert.equal(result.byGroup['새군'].registered, 1);
  assert.equal(result.byGroup['미배정'].registered, 2);
  assert.equal(app.sent[1].to, 'spring@example.test');
  assert.equal(app.sent.length, 2);
  assert.match(app.sent[0].htmlBody, /미배정/);
  assert.doesNotMatch(app.sent[1].htmlBody, /이전 이름|비슷한 이름/);
  app.sent.length = 0;
  app.context.buildAndSendWeeklyReports_({
    syncResult: { discrepancies: [], ambiguous: [], unmatched: [] },
    sendEmail: true, forceTestRecipient: true, label: '검증'
  });
  assert.equal(app.sent.length, 1);
  assert.match(app.sent[0].subject, /^\[TEST\] /);
  assert.notEqual(app.sent[0].to, 'spring@example.test');

  useLatestVersion(app.context, renamed);
  const renamedDashboard = app.context.updateNewFamilyStatus_({ dryRun: true });
  assert.equal(renamedDashboard.unassigned, 1);
  assert.equal(renamedDashboard.attention[0].name, '이전 이름');
  const renamedReport = app.context.buildAndSendWeeklyReports_({
    syncResult: { discrepancies: [], ambiguous: [], unmatched: [] }, sendEmail: false, label: '검증'
  });
  assert.equal(renamedReport.byGroup['봄'].registered, 1);
  assert.equal(renamedReport.byGroup['미배정'].registered, 2);
}

{
  const app = registration();
  const matrix = Array.from({ length: 12 }, () => new Array(10).fill(''));
  matrix[0][9] = '5/10';
  matrix[1][9] = '일반';
  matrix[2][2] = '석군';
  matrix[2][3] = 8;
  matrix[3][2] = '새봄군';
  matrix[3][3] = 4;
  const book = spreadsheet('registration', {
    '등록 새가족': [['번호'], registered('새군', '새 이름'), registered('석', '이전 이름', '이전팀')],
    '상반기 결산': matrix
  });
  app.context.getRegistrationSpreadsheet_ = () => book;
  const result = app.context.generateSettlementReport_({ dryRun: false });
  const sheet = book.getSheetByName('상반기 결산');
  assert.equal(result.counted, 2);
  assert.equal(sheet.rows[3][9], 1);
  assert.equal(sheet.rows[2][9], 0);
  assert.equal(sheet.rows[2][3], 8);
  assert.equal(sheet.rows[3][3], 4);
  assert.equal(sheet.rows[11][9], 2);
  assert.equal(sheet.rows[11][4], 2);
  assert.equal(sheet.rows.find(row => row[0] === '미배정')[9], 1);
  useLatestVersion(app.context, renamed);
  const afterRename = app.context.generateSettlementReport_({ dryRun: false });
  assert.equal(afterRename.counted, 2);
  assert.equal(sheet.rows[3][2], '새봄군');
  assert.equal(sheet.rows[3][3], 4);
  assert.equal(sheet.rows[3][9], 1);
  assert.equal(sheet.rows.find(row => row[0] === '다음계절군')[9], 1);
}


{
  const app = registration();
  const visitor = (group, name) => [1, '2026-10-31', 4, group, '', name, '', '', '', '', '', 'O'];
  const existing = [visitor('새봄군', '새 이름'), visitor('석', '이전 이름')];
  const plan = app.context.buildVisitorSyncPlan_([], existing, [],
    { start: '2026-10-04', end: '2026-11-01', today: '2026-11-02' });
  assert.equal(plan.summary.groups['새군'], 1);
  assert.equal(plan.summary.groups['미배정'], 1);
  assert.equal(plan.campaign.event, 1);
  assert.equal(plan.campaign.unassigned, 1);
  useLatestVersion(app.context, renamed);
  const formulas = app.context.buildVisitorCampaignFormulaRows_(['새봄군', '합계'], 20,
    { start: '2026-10-04', end: '2026-11-01' });
  for (const row of formulas) {
    assert.match(row[0], /="새군"/);
    assert.match(row[0], /="새봄군"/);
  }
}

{
  const app = registration();
  const row = registered('조', '예시이름');
  row[4] = '조팀';
  const book = spreadsheet('registration', { '등록 새가족': [['번호'], row] });
  const attendance = spreadsheet('attendance', {
    '설문지 응답 시트1': [['날짜'],
      sourceRow(2, '2026-11-08T04:00:00Z', 2, '석군', '이전팀').values,
      sourceRow(3, '2026-11-22T04:00:00Z', 3, '새봄군', '봄팀(새봄군)').values,
      sourceRow(4, '2026-11-29T04:00:00Z', 4, '조군', '봄팀').values]
  });
  app.context.getRegistrationSpreadsheet_ = () => book;
  app.context.SpreadsheetApp.openById = () => attendance;
  const properties = {};
  app.context.PropertiesService.getScriptProperties = () => ({ getProperties: () => properties });
  const result = app.context.reconcileRegistrationWithLatestAttendance_({ dryRun: true });
  assert.equal(result.changes.find(change => change.field === '군')?.after, '새군');
  assert.equal(result.review.length, 1);
  const originalReader = app.context.readOrgConfiguration_;
  const contactUpdate = {
    ...current,
    id: 'contact-update',
    effectiveAt: new Date('2026-11-23T00:00:00+09:00'),
    groups: [{ ...current.groups[0], recipient: 'new-contact@example.test' }, current.groups[1]]
  };
  app.context.readOrgConfiguration_ = date => date == null || Number(date) >= Number(contactUpdate.effectiveAt) ?
    contactUpdate : originalReader(date);
  const afterContactUpdate = app.context.reconcileRegistrationWithLatestAttendance_({ dryRun: true });
  assert.equal(afterContactUpdate.changes.find(change => change.field === '군')?.after, '새군');
  app.context.readOrgConfiguration_ = originalReader;
  useLatestVersion(app.context, renamed);
  const afterRename = app.context.reconcileRegistrationWithLatestAttendance_({ dryRun: true });
  assert.equal(afterRename.changes.find(change => change.field === '군')?.after, '봄');
  app.context.readOrgConfiguration_ = originalReader;
  useLatestVersion(app.context, {
    ...renamed,
    groups: [{ ...renamed.groups[0], id: 'different-group' }, renamed.groups[1]]
  });
  const borrowedAlias = app.context.reconcileRegistrationWithLatestAttendance_({ dryRun: true });
  assert.equal(borrowedAlias.changes.length, 0);
  app.context.readOrgConfiguration_ = originalReader;
  useLatestVersion(app.context, renamed);
  const owner = { nameKey: '예시이름', dateKey: 'month-day:5/10' };
  const key = app.evaluate('REGISTRATION_AUTOMATION.correctionStatePrefix') + 'V2_' + encodeURIComponent(JSON.stringify(owner));
  properties[key] = JSON.stringify({ version: 2, owner, fields: { group: { protected: true } } });
  const protectedResult = app.context.reconcileRegistrationWithLatestAttendance_({ dryRun: true });
  assert.equal(protectedResult.changes.length, 0);
  assert.equal(protectedResult.protected.length, 2);
}

console.log('조직 설정 교육·등록 보고 검증 통과');
