// Validates: REQ-CARRY-001, REQ-CARRY-002, REQ-CARRY-003
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { spreadsheet } = require('./helpers/fake-sheets');
const org2027 = require('./fixtures/org-2027');

const root = path.resolve(__dirname, '..');
const files = [
  'registration-project/등록새가족-군현황 자동 배치.gs',
  'registration-project/이전 회기 이어받기.gs',
  'registration-project/CompletionMailScope.gs',
  'registration-project/등록 새가족 새가족교육 수료현황 자동화.gs'
];
const TODAY = new Date(2026, 11, 11, 11, 0, 0); // 2026-12-11 금요일 정기 실행
const header = [['번호']];

function load() {
  const context = vm.createContext({ console: { log() {}, error() {} } });
  files.forEach(file => vm.runInContext(fs.readFileSync(path.join(root, file), 'utf8'), context));
  context.Utilities = { formatDate: date => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul' }).format(new Date(date)) };
  return context;
}

// '등록 새가족' 열 배치: B 날짜, C 부, D 군, E 팀, F 이름, G 성별, J 전화
function reg(date, group, team, name, phone) {
  const row = Array(11).fill('');
  row[1] = date; row[2] = '4'; row[3] = group; row[4] = team; row[5] = name; row[6] = '여'; row[9] = phone;
  return row;
}
// '교육 출석 현황' 열 배치: C 군, D 팀, E 이름, G 전화, H~K 1~4주차
function edu(group, team, name, phone, weeks) {
  const row = Array(13).fill('');
  row[2] = group; row[3] = team; row[4] = name; row[6] = phone;
  weeks.forEach((value, index) => { row[7 + index] = value; });
  return row;
}
function done(name, phone, optOut, note) {
  const row = Array(15).fill('');
  row[4] = name; row[6] = phone; row[12] = optOut; row[13] = ''; row[14] = note;
  return row;
}

function setup({ current = [], previous = [], previousDone = [], currentDone = [], education = [], configuration = null, previousTabs = true }) {
  const c = load();
  const cfg = vm.runInContext('REGISTRATION_AUTOMATION', c);
  const carry = vm.runInContext('REGISTRATION_CARRY_OVER', c);
  const books = {};
  books[cfg.registrationSpreadsheetId] = spreadsheet('2027', {
    [cfg.registrationSheetName]: header.concat(current),
    [cfg.completionSheetName]: header.concat(currentDone)
  });
  books[cfg.educationSpreadsheetId] = spreadsheet('edu', { [cfg.educationSheetName]: header.concat(education) });
  books[carry.spreadsheetId] = spreadsheet('2026', previousTabs ? {
    [carry.registrationSheetName]: header.concat(previous),
    [carry.completionSheetName]: header.concat(previousDone)
  } : {});
  const opened = [];
  c.SpreadsheetApp = { openById: id => { opened.push(id); return books[id]; } };
  c.readRegistrationOrg_ = () => configuration;
  c.findOrgGroup_ = (config, value) => config.groups.find(group =>
    [group.key, group.label, ...(group.aliases || [])].includes(String(value || '').trim())) || null;
  const completion = () => books[cfg.registrationSpreadsheetId].getSheetByName(cfg.completionSheetName).rows.slice(1);
  return { c, cfg, carry, books, opened, completion, prevBook: books[carry.spreadsheetId] };
}

// TEST-CARRY-001 기간·중복·빈 2027 명단
{
  const t = setup({
    previous: [
      reg(new Date(2026, 7, 1), '조', '보배', '기간밖', '010-1111-0001'),     // 15주 전(8/28)보다 이르다
      reg('9/20', '조', '보배', '연도없음', '010-1111-0002'),                // 2026-09-20
      reg('', '조', '보배', '날짜없음', '010-1111-0003'),
      reg(new Date(2026, 10, 29), '조', '보배', '겹침', '010-1111-0004'),
      reg(new Date(2026, 7, 28), '조', '보배', '경계', '010-1111-0005')      // 기간 시작일 당일
    ],
    current: [reg('12/6', '남', '보배', '겹침', '01011110004')],
    education: [edu('조', '보배', '연도없음', '010-1111-0002', [new Date(2026, 8, 27), '', '', ''])]
  });
  const result = t.c.syncCompletionData_({ dryRun: false, today: TODAY });
  const rows = t.completion();
  const names = rows.map(row => row[4]);
  assert.deepEqual(names, ['연도없음', '날짜없음', '경계', '겹침'], '기간 안·날짜 없음만 이어받고 2027 줄이 뒤에 온다');
  assert.equal(rows[0][0], 1); assert.equal(rows[3][0], 4, '번호는 이어서 매긴다');
  const anchored = rows[0][7];
  assert.equal(Object.prototype.toString.call(anchored), '[object Date]');
  assert.equal(anchored.getFullYear(), 2026, '연도 없는 등록일은 2026년으로 쓴다');
  assert.equal(anchored.getMonth(), 8); assert.equal(anchored.getDate(), 20);
  assert.ok(rows[0][8], '교육 출석이 전화번호로 붙는다');
  assert.equal(rows[1][7], '', '날짜 없는 줄은 날짜 칸을 비운 채 넣는다');
  assert.deepEqual({ ...result.carryOver }, { carried: 3, unmapped: 0, undated: 1, future: 0, sharedPhone: 0, skipped: false });
  assert.equal(result.registrations, 4);
  assert.equal(t.prevBook.writes, 0, '2026 파일에는 쓰지 않는다');

  // 빈 2027 명단: 이어받은 줄만으로도 수료현황이 채워진다(오늘 아침의 0명 보고 재현 방지)
  const empty = setup({ previous: [reg(new Date(2026, 10, 1), '조', '보배', '최근', '010-2222-0001')] });
  empty.c.syncCompletionData_({ dryRun: false, today: TODAY });
  assert.deepEqual(empty.completion().map(row => row[4]), ['최근']);
  const report = empty.c.buildAndSendWeeklyReports_({
    sendEmail: false, syncResult: { discrepancies: [], ambiguous: [], unmatched: [] }, label: '시험'
  });
  assert.equal(report.total.registered, 1, '빈 2027 명단이어도 보고가 0명이 아니다');

  // 2026 탭을 읽지 못하면 쓰기 전에 멈춘다
  const missing = setup({ previousTabs: false, currentDone: [done('보존', '010-3333-0001', 'O', '메모')] });
  const before = JSON.stringify(missing.completion());
  assert.throws(() => missing.c.syncCompletionData_({ dryRun: false, today: TODAY }), /이어받기를 멈췄습니다/);
  assert.equal(JSON.stringify(missing.completion()), before, '오류가 나도 2027 수료현황은 그대로다');

  // 기간이 2026년을 모두 지나면 2026 파일을 열지 않는다
  const late = setup({});
  late.c.syncCompletionData_({ dryRun: true, today: new Date(2027, 3, 20) });
  assert.ok(!late.opened.includes(late.carry.spreadsheetId), '2027-04-20 실행은 2026 파일을 열지 않는다');

  // 문자공지 명단과 같은 기간 값을 쓴다
  const notice = fs.readFileSync(path.join(root, 'education-project/문자 명단 리스트.gs'), 'utf8');
  assert.equal(Number(notice.match(/weeksLimit:\s*(\d+)/)[1]), t.carry.weeksLimit);
  assert.equal(notice.match(/fixedStartDate:\s*'([^']+)'/)[1], t.carry.fixedStartDate);
}

// TEST-CARRY-002 팀 기준 군 바꾸기
{
  const configuration = org2027.version();
  const t = setup({
    configuration,
    previous: [
      reg(new Date(2026, 10, 1), '신', '가예', '예군행', '010-4444-0001'),
      reg(new Date(2026, 10, 1), '신', '존귀', '사라진팀', '010-4444-0002'),
      reg(new Date(2026, 10, 1), '조', '보배(리더)', '괄호팀', '010-4444-0003'),
      reg(new Date(2026, 10, 1), '임', '푸릇', '바뀐이름', '010-4444-0005'),
      reg(new Date(2026, 10, 1), '전', '로뎀(임원)', '바뀐괄호', '010-4444-0006'),
      reg(new Date(2026, 10, 1), '총', '서사(임원)', '서사팀', '010-4444-0007')
    ],
    education: [
      edu('신', '가예', '예군행', '010-4444-0001', [new Date(2026, 10, 8), '', '', '']),
      edu('임', '푸릇', '바뀐이름', '010-4444-0005', [new Date(2026, 10, 8), '', '', ''])
    ]
  });
  const result = t.c.syncCompletionData_({ dryRun: false, today: TODAY });
  const rows = t.completion();
  assert.deepEqual(rows.map(row => [row[1], row[2]]), [
    ['예군', '가예'], ['신군(2026)', '존귀'], ['남군', '보배'],
    ['임군', '예사'], ['전군', '모어'], ['남군', '서사(임원)']
  ]);
  assert.equal(result.carryOver.unmapped, 1, '사라진 팀만 미배정이다');
  assert.equal(result.discrepancies.length, 0, '2026 원래 군·팀으로 교육 시트와 비교한다');

  t.c.readRegistrationOrg_ = () => configuration;
  const report = t.c.buildAndSendWeeklyReports_({
    sendEmail: false, syncResult: { discrepancies: [], ambiguous: [], unmatched: [] }, label: '시험'
  });
  assert.equal(report.byGroup['예'].registered, 1, '2026 신군 가예팀은 2027 예군으로 센다');
  assert.equal(report.byGroup['임'].registered, 1, '2026 푸릇팀은 바뀐 이름 예사팀으로 2027 임군에 센다');
  assert.equal(report.byGroup['전'].registered, 1, '2026 로뎀팀은 바뀐 이름 모어팀으로 2027 전군에 센다');
  assert.equal(report.byGroup['남'].registered, 2, '2026 보배팀과 군만 정한 서사팀은 2027 남군으로 센다');
  assert.equal(report.byGroup['미배정'].registered, 1, '팀을 찾지 못한 줄은 미배정이다');
  assert.ok(!report.byGroup['신'], '2026 신군 줄이 2027 신군으로 가지 않는다');

  const plain = setup({ previous: [reg(new Date(2026, 10, 1), '신', '가예', '설정없음', '010-4444-0004')] });
  plain.c.syncCompletionData_({ dryRun: false, today: TODAY });
  assert.deepEqual(plain.completion().map(row => [row[1], row[2]]), [['신', '가예']], '설정이 없으면 2026 값 그대로');
}

// TEST-CARRY-003 수동 입력 이어받기
{
  const t = setup({
    previous: [
      reg(new Date(2026, 10, 1), '조', '보배', '거부', '010-5555-0001'),
      reg(new Date(2026, 10, 1), '조', '보배', '새값', '010-5555-0002'),
      reg(new Date(2026, 10, 1), '조', '보배', '중복', '010-5555-0003')
    ],
    previousDone: [
      done('거부', '01055550001', 'O', '2026 메모'),
      done('새값', '010-5555-0002', 'O', '2026 값'),
      done('중복', '010-5555-0003', 'O', ''),
      done('중복', '010-5555-0003', '', '')
    ],
    currentDone: [done('새값', '010-5555-0002', '', '2027 값')]
  });
  t.c.syncCompletionData_({ dryRun: false, today: TODAY });
  const byName = Object.fromEntries(t.completion().filter(row => row[4]).map(row => [row[4], row.slice(12)]));
  assert.deepEqual(byName['거부'], ['O', '', '2026 메모'], '2026 문자 거부를 이어받는다');
  assert.deepEqual(byName['새값'], ['O', '', '2027 값'], '비고는 2027 값이 먼저이고, 문자 거부는 2026 값을 따로 잇는다');
  assert.deepEqual(byName['중복'], ['O', '', ''], '같은 번호가 여러 줄이어도 한 줄이라도 문자 거부면 거부를 남긴다');

  // 첫 동기화 뒤 2026 수료현황에 문자 거부를 새로 적으면 다음 동기화에서 이어진다
  const later = t.prevBook.getSheetByName(t.carry.completionSheetName);
  later.rows.push(done('늦은거부', '010-5555-0004', 'O', ''));
  t.prevBook.getSheetByName(t.carry.registrationSheetName).rows.push(
    reg(new Date(2026, 10, 2), '조', '보배', '늦은거부', '010-5555-0004'));
  later.rows[later.rows.length - 1][12] = '';
  t.c.syncCompletionData_({ dryRun: false, today: TODAY });
  later.rows[later.rows.length - 1][12] = 'O';
  t.c.syncCompletionData_({ dryRun: false, today: TODAY });
  const lateRow = t.completion().find(row => row[4] === '늦은거부');
  assert.equal(lateRow[12], 'O', '2027 수동 칸이 비어 있으면 나중에 적은 2026 거부도 잇는다');
}

// TEST-CARRY-004 문자 거부는 어떤 경우에도 빠지지 않는다 (Codex 3차 검토 지적 1~4)
{
  // 지적 1: 2026·2027 양쪽에 등록된 사람도 2026 거부를 잇는다
  const both = setup({
    previous: [reg(new Date(2026, 10, 1), '조', '보배', '양쪽', '010-6666-0001')],
    previousDone: [done('양쪽', '010-6666-0001', 'O', '')],
    current: [reg('12/6', '조', '보배', '양쪽', '010-6666-0001')]
  });
  both.c.syncCompletionData_({ dryRun: false, today: TODAY });
  assert.deepEqual(both.completion().map(row => [row[4], row[12]]), [['양쪽', 'O']], '양쪽 등록자의 2026 거부를 잇는다');

  // 지적 2: 2027에 비고만 있어도 2026 거부는 칸마다 따로 잇는다
  const noteOnly = setup({
    previous: [reg(new Date(2026, 10, 1), '조', '보배', '비고만', '010-6666-0002')],
    previousDone: [done('비고만', '010-6666-0002', 'O', '2026 메모')],
    currentDone: [done('비고만', '010-6666-0002', '', '2027 메모')]
  });
  noteOnly.c.syncCompletionData_({ dryRun: false, today: TODAY });
  assert.deepEqual(noteOnly.completion().filter(row => row[4]).map(row => row.slice(12)), [['O', '', '2027 메모']],
    '비고만 있어도 문자 거부는 2026 값을 잇고 비고는 2027이 먼저다');

  // 지적 3: 2026 등록이 같은 번호로 두 줄이어도 두 번째 실행에서 거부가 지워지지 않는다
  const dup = setup({
    previous: [
      reg(new Date(2026, 10, 1), '조', '보배', '두줄', '010-6666-0003'),
      reg(new Date(2026, 10, 2), '조', '보배', '두줄', '010-6666-0003')
    ],
    previousDone: [done('두줄', '010-6666-0003', 'O', '')]
  });
  dup.c.syncCompletionData_({ dryRun: false, today: TODAY });
  dup.c.syncCompletionData_({ dryRun: false, today: TODAY });
  assert.deepEqual(dup.completion().filter(row => row[4]).map(row => row[12]), ['O', 'O'], '두 번 실행해도 거부가 남는다');

  // 지적 4: 2026 파일을 읽는 사이 2027 수료현황에 적은 문자 거부가 덮이지 않는다
  const race = setup({
    previous: [reg(new Date(2026, 10, 1), '조', '보배', '동시입력', '010-6666-0004')],
    current: [reg('12/6', '조', '보배', '새줄', '010-6666-0005')],
    currentDone: [done('새줄', '010-6666-0005', '', '')]
  });
  const realOpen = race.c.SpreadsheetApp.openById;
  race.c.SpreadsheetApp.openById = id => {
    if (id === race.carry.spreadsheetId) race.books[race.cfg.registrationSpreadsheetId]
      .getSheetByName(race.cfg.completionSheetName).rows[1][12] = 'O';
    return realOpen(id);
  };
  race.c.syncCompletionData_({ dryRun: false, today: TODAY });
  assert.equal(race.completion().find(row => row[4] === '새줄')[12], 'O', '읽는 도중 적은 거부가 남는다');

  // 지적 5: 번호 표기가 달라도 같은 사람이고, 이름이 다르면 다른 사람이다
  const phone = setup({
    previous: [
      reg(new Date(2026, 10, 1), '조', '보배', '국가번호', '+82 10-6666-0006'),
      reg(new Date(2026, 10, 1), '조', '보배', '가족', '010-6666-0007')
    ],
    previousDone: [done('국가번호', '+821066660006', 'O', '')],
    current: [reg('12/6', '조', '보배', '국가번호', '010-6666-0006'), reg('12/6', '조', '보배', '다른사람', '010-6666-0007')]
  });
  const phoneResult = phone.c.syncCompletionData_({ dryRun: false, today: TODAY });
  assert.deepEqual(phone.completion().map(row => [row[4], row[12]]),
    [['가족', ''], ['국가번호', 'O'], ['다른사람', '']], '표기가 달라도 한 사람으로 세고 거부를 잇는다. 번호만 같은 다른 이름은 둘 다 센다');
  assert.equal(phoneResult.carryOver.sharedPhone, 1);

  // 지적 6: 2026 탭의 열이 밀렸으면 쓰기 전에 멈춘다
  const shifted = setup({
    previous: [reg(new Date(2026, 10, 1), '조', '보배', '밀림', '010-6666-0008').map((v, i, a) => a[i + 1] ?? '')],
    currentDone: [done('보존', '010-6666-0009', 'O', '')]
  });
  const shiftedBefore = JSON.stringify(shifted.completion());
  assert.throws(() => shifted.c.syncCompletionData_({ dryRun: false, today: TODAY }), /열 배치가 달라 보여/);
  assert.equal(JSON.stringify(shifted.completion()), shiftedBefore, '열이 밀려도 2027 수료현황은 그대로다');

  // 지적 7: 오늘보다 늦은 등록일은 넣지 않고, 오늘은 넣는다
  const future = setup({
    previous: [
      reg(new Date(2026, 11, 12), '조', '보배', '내일', '010-6666-0010'),
      reg(new Date(2026, 11, 11), '조', '보배', '오늘', '010-6666-0011')
    ]
  });
  const futureResult = future.c.syncCompletionData_({ dryRun: false, today: TODAY });
  assert.deepEqual(future.completion().map(row => row[4]), ['오늘']);
  assert.equal(futureResult.carryOver.future, 1);

  // 미리보기는 2027 수료현황에 쓰지 않는다
  const preview = setup({ previous: [reg(new Date(2026, 10, 1), '조', '보배', '미리', '010-6666-0012')] });
  preview.c.syncCompletionData_({ dryRun: true, today: TODAY });
  assert.deepEqual(preview.completion(), [], '미리보기는 쓰지 않는다');
}

// TEST-CARRY-004 보강 (Codex 4차 검토 지적)
{
  // 실행 도중 줄이 늘면 모르는 줄을 덮지 않고 멈춘다
  const grow = setup({
    previous: [reg(new Date(2026, 10, 1), '조', '보배', '늘어남', '010-8888-0001')],
    current: [reg('12/6', '조', '보배', '기존', '010-8888-0002')],
    currentDone: [done('기존', '010-8888-0002', '', '')]
  });
  const realOpen = grow.c.SpreadsheetApp.openById;
  grow.c.SpreadsheetApp.openById = id => {
    if (id === grow.carry.spreadsheetId) grow.books[grow.cfg.registrationSpreadsheetId]
      .getSheetByName(grow.cfg.completionSheetName).rows.push(done('새로적음', '010-8888-0003', 'O', ''));
    return realOpen(id);
  };
  assert.throws(() => grow.c.syncCompletionData_({ dryRun: false, today: TODAY }), /줄 수가 바뀌어/);
  assert.deepEqual(grow.completion().map(row => [row[4], row[12]]), [['기존', ''], ['새로적음', 'O']], '줄이 늘면 아무것도 덮지 않는다');


  // 명단 밖(P열) 메모와 기간 밖의 번호 없는 옛 기록은 보고를 막지 않는다
  const outside = setup({
    previous: [
      ...Array.from({ length: 6 }, (_, i) => reg(new Date(2026, 5, 1 + i), '조', '보배', '옛기록' + i, '')),
      reg(new Date(2026, 10, 1), '조', '보배', '정상', '010-8888-0010')
    ],
    current: [reg('12/6', '조', '보배', '기존', '010-8888-0011')]
  });
  const realOpen2 = outside.c.SpreadsheetApp.openById;
  outside.c.SpreadsheetApp.openById = id => {
    if (id === outside.carry.spreadsheetId) outside.books[outside.cfg.registrationSpreadsheetId]
      .getSheetByName(outside.cfg.completionSheetName).rows.push(['', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '명단 밖 메모']);
    return realOpen2(id);
  };
  outside.c.syncCompletionData_({ dryRun: false, today: TODAY });
  assert.deepEqual(outside.completion().filter(row => row[4]).map(row => row[4]), ['정상', '기존']);

  // 거부 표시는 대소문자·공백과 상관없이 'O'로 본다(토요일 문자 명단과 같다)
  const lower = setup({
    previous: [reg(new Date(2026, 10, 1), '조', '보배', '소문자', '010-8888-0004')],
    previousDone: [done('소문자', '010-8888-0004', ' o ', '')],
    currentDone: [done('소문자', '010-8888-0004', 'x', '')]
  });
  lower.c.syncCompletionData_({ dryRun: false, today: TODAY });
  assert.equal(String(lower.completion()[0][12]).trim().toUpperCase(), 'O', ' o 도 거부이고 2027의 다른 표시보다 먼저다');

  // 번호 표기: 괄호 0, 앞 0이 사라진 숫자 칸, 교육 출석도 같은 번호로 붙는다
  const forms = setup({
    previous: [
      reg(new Date(2026, 10, 1), '조', '보배', '괄호', '+82 (0)10-8888-0005'),
      reg(new Date(2026, 10, 1), '조', '보배', '숫자칸', 1088880006)
    ],
    previousDone: [done('괄호', '010-8888-0005', 'O', ''), done('숫자칸', '010-8888-0006', 'O', '')],
    education: [edu('조', '보배', '괄호', '+82 10-8888-0005', [new Date(2026, 10, 8), '', '', ''])]
  });
  forms.c.syncCompletionData_({ dryRun: false, today: TODAY });
  assert.deepEqual(forms.completion().map(row => [row[4], row[12], Boolean(row[8])]), [['괄호', 'O', true], ['숫자칸', 'O', false]],
    '표기가 달라도 거부가 이어지고 교육 출석도 붙는다');

  // 번호를 같이 쓰는 가족: 거부는 번호 기준, 비고는 이름 기준
  const family = setup({
    previous: [
      reg(new Date(2026, 10, 1), '조', '보배', '엄마', '010-8888-0007'),
      reg(new Date(2026, 10, 1), '조', '보배', '아이', '010-8888-0007')
    ],
    previousDone: [done('엄마', '010-8888-0007', 'O', '엄마 메모')]
  });
  family.c.syncCompletionData_({ dryRun: false, today: TODAY });
  assert.deepEqual(family.completion().map(row => [row[4], row[12], row[14]]), [['엄마', 'O', '엄마 메모'], ['아이', 'O', '']],
    '같은 번호면 둘 다 거부이고, 비고는 이름이 같은 줄만 잇는다');

  // 2026 수료현황의 문자 거부 열이 밀리면(긴 글이 들어옴) 쓰기 전에 멈춘다
  const mshift = setup({
    previous: [reg(new Date(2026, 10, 1), '조', '보배', '밀림', '010-8888-0008')],
    previousDone: [done('밀림', '010-8888-0008', '이 칸에 긴 비고가 들어와 있다', '')]
  });
  assert.throws(() => mshift.c.syncCompletionData_({ dryRun: false, today: TODAY }), /열 배치가 달라 보여/);

  // 미래 등록일만 걸러진 실행에도 관리자 보고에 알린다
  const futureOnly = setup({ previous: [reg(new Date(2026, 11, 12), '조', '보배', '내일', '010-8888-0009')] });
  const futureResult = futureOnly.c.syncCompletionData_({ dryRun: false, today: TODAY });
  assert.match(futureOnly.c.createCarryOverReportText_(futureResult), /오늘보다 늦어 제외한 인원: 1명/);
}

// TEST-CARRY-005 다시 만든 수료현황을 토요일 문자공지의 두 명단에 넘긴다.
{
  const refused = setup({
    previous: [
      reg(new Date(2026, 10, 20), '조', '보배', '거부자', '010-7777-0001'),
      reg(new Date(2026, 10, 20), '조', '보배', '대상자', '010-7777-0002'),
      reg(new Date(2026, 10, 20), '조', '보배', '양쪽거부', '010-7777-0003'),
      reg(new Date(2026, 10, 20), '조', '보배', '진행대상', '010-7777-0004')
    ],
    previousDone: [done('거부자', '010-7777-0001', 'O', ''), done('양쪽거부', '010-7777-0003', 'O', '')],
    current: [reg('12/6', '조', '보배', '양쪽거부', '010-7777-0003')],
    education: [
      edu('조', '보배', '양쪽거부', '+82 (0)10-7777-0003', ['2026-12-06', '', '', '']),
      edu('조', '보배', '진행대상', '010-7777-0004', ['2026-12-06', '', '', ''])
    ]
  });
  refused.c.syncCompletionData_({ dryRun: false, today: TODAY });
  const notice = vm.createContext({ console: { log() {}, error() {} } });
  ['교육 출석 현황 업데이트.gs', '문자 명단 리스트.gs'].forEach(file =>
    vm.runInContext(fs.readFileSync(path.join(root, 'education-project', file), 'utf8'), notice));
  const cfg = vm.runInContext('NOTIFICATION_CONFIG', notice);
  const educationCfg = vm.runInContext('EDUCATION_AUTOMATION', notice);
  const completionSheet = refused.books[refused.cfg.registrationSpreadsheetId].getSheetByName(refused.cfg.completionSheetName);
  const educationSheet = refused.books[refused.cfg.educationSpreadsheetId].getSheetByName(refused.cfg.educationSheetName);
  notice.SpreadsheetApp = {
    openById(id) {
      if (id === educationCfg.masterSpreadsheetId) {
        return { getSheetByName: name => name === educationCfg.masterSheetName ? educationSheet : null };
      }
      assert.equal(id, cfg.registrationSpreadsheetId);
      return { getSheetByName: name => name === cfg.registrationSheetName ? completionSheet : null };
    }
  };
  notice.Utilities = refused.c.Utilities;
  const cutoff = new Date(2026, 7, 29);
  const names = list => Array.from(list, person => person.name);
  assert.deepEqual(names(notice.getNotStartedList_(cutoff)), ['대상자'],
    '2026 거부자는 등록 후 교육 미진행 명단에서 빠진다');
  assert.deepEqual(names(notice.getEducationInProgressList_(cutoff)), ['진행대상'],
    '2026 거부자는 전화번호 표기가 다른 교육 진행 중 명단에서도 빠진다');

  // 두 Apps Script 프로젝트의 전화번호 키는 같은 입력에 같은 결과를 낸다.
  const numbers = [
    ['010-7777-0003', '01077770003'],
    ['+82 10 7777 0003', '01077770003'],
    ['+82 (0)10-7777-0003', '01077770003'],
    ['82 010-7777-0003', '01077770003'],
    [1077770003, '01077770003'],
    [117770003, '0117770003'],
    ['+82 11-777-0003', '0117770003'],
    ['02-777-0003', '027770003'],
    ['82-123', '82123'],
    ['번호 없음', ''],
    [null, '']
  ];
  for (const [value, expected] of numbers) {
    const registrationKey = refused.c.carryOverPhoneKey_(value);
    assert.equal(registrationKey, expected);
    assert.equal(notice.notificationPhoneKey_(value), registrationKey);
  }
}

console.log('2026 등록자 이어받기 기간·중복·군 매핑·수동 입력 통과');
