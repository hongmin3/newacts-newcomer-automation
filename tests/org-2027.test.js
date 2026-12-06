// 2027 군·팀 편성이 출석·교육·등록 코드 전체에서 같은 기준으로 동작하는지 확인한다.
// Validates: REQ-ORGSETTINGS-003, REQ-ORGSETTINGS-004
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { load, spreadsheet } = require('./helpers/fake-sheets');
const org = require('./fixtures/org-2027');

const config = org.version();
const readFile = (...parts) => fs.readFileSync(path.resolve(__dirname, '..', ...parts), 'utf8');
const findOrgGroup = (configuration, value) =>
  configuration.groups.find(group => [group.key, group.label, ...(group.aliases || [])].includes(String(value || '').trim())) || null;

// 1. 편성표 자체: 9개 군, 41개 팀, 팀 이름은 모든 군에서 겹치지 않는다.
{
  assert.equal(org.groups.length, 9);
  const teams = org.groups.flatMap(group => group.teams);
  assert.equal(teams.length, 41);
  assert.equal(new Set(teams).size, 41, '팀 이름이 두 군에 겹치면 팀만으로 소속을 찾을 수 없다');
  assert.deepEqual(org.groups.map(group => group.key), ['예', '남', '신', '운', '비', '임', '지', '전', '슬']);
  org.groups.forEach(group => assert.equal(group.label, group.key + '군'));
}

// 1-1. 운영 안내 문서의 편성표와 붙여넣기 표가 기준표와 같다.
{
  const doc = readFile('docs', 'org-2027.md');
  const tableRows = doc.split('\n').filter(line => /^\| \S+군 \| \S \| /.test(line))
    .map(line => line.split('|').slice(1, 4).map(cell => cell.trim()));
  assert.deepEqual(tableRows, org.groups.map(group => [group.label, group.key, group.teams.join(', ')]));
  const blocks = [...doc.matchAll(/```text\n([\s\S]*?)\n```/g)].map(match => match[1].split('\n').map(line => line.split('\t')));
  assert.equal(blocks.length, 2);
  assert.deepEqual(blocks[0].map(row => [row[0], row[1], row[2], row[3], row[4]]),
    org.groups.map((group, index) => [group.key, group.label, String(index + 1), '', 'TRUE']));
  assert.deepEqual(blocks[1].map(row => row.join('|')),
    org.groups.flatMap(group => group.teams.map((team, index) => [group.label, team, index + 1, 'TRUE'].join('|'))));
}

// 2. 출석 웹앱: 새 편성의 모든 군·팀을 받고, 옛 편성과 군이 어긋난 선택은 거절한다.
{
  const app = load('attendance-webapp/Code.gs');
  app.context.readOrgConfiguration_ = () => config;
  const organization = app.context.getAttendanceOrganization_(new Date('2026-12-06T10:00:00+09:00'));
  const publicView = app.context.publicAttendanceOrganization_(organization);
  assert.deepEqual(publicView.groups.map(group => group.label), org.groups.map(group => group.label));
  assert.equal(publicView.groups.flatMap(group => group.teams).length, 41);
  for (const group of org.groups) {
    for (const team of group.teams) {
      assert.doesNotThrow(() => app.context.validateAttendanceAffiliation_(
        { gun: group.label, team: team + '(' + group.label + ')' }, organization), group.label + ' ' + team);
    }
  }
  assert.throws(() => app.context.validateAttendanceAffiliation_(
    { gun: '조군', team: '보배(조군)' }, organization), /군을 다시 선택/);
  assert.throws(() => app.context.validateAttendanceAffiliation_(
    { gun: '예군', team: '보배(예군)' }, organization), /팀을 다시 선택/);
  const retired = [['남군', '서사'], ['운군', '여신'], ['임군', '푸릇'], ['전군', '로뎀']];
  for (const [gun, team] of retired) {
    assert.throws(() => app.context.validateAttendanceAffiliation_(
      { gun, team: team + '(' + gun + ')' }, organization), /팀을 다시 선택/);
    const formRecord = app.context.attendanceFormRecord_({ week: 2, gun, team }, organization);
    assert.equal(formRecord.week, 2, '폐지된 팀의 기존 교육 주차를 잇는다');
    assert.equal(formRecord.team, '', '현재 팀을 다시 선택하도록 비워 둔다');
  }
  assert.doesNotThrow(() => app.context.validateAttendanceAffiliation_(
    { gun: '군을 잘 모르겠어요', team: '팀을 잘모르겠어요(새가족부원에게 문의주세요)' }, organization));
}

// 3. 교육 출석 현황: 2주차까지 들은 사람이 새 편성에서 3주차를 한 번만 기록하고 새 소속이 반영된다.
function education(rows) {
  const app = load('education-project/교육 출석 현황 업데이트.gs');
  app.context.readOrgConfiguration_ = () => config;
  app.context.findOrgGroup_ = findOrgGroup;
  const book = spreadsheet('current', { '교육 출석 현황': [['번호'], ...rows] });
  app.context.SpreadsheetApp.openById = () => book;
  return { app, book, sheet: book.getSheetByName('교육 출석 현황') };
}
{
  const old = [1, '4', '조', '보배', '예시이름', '여', '010-0000-0001', '2026-11-22', '2026-11-29', '', '', '', ''];
  const { app, sheet } = education([old]);
  const third = { sourceRow: 5, timestampMs: new Date('2026-12-06T04:00:00Z').getTime(),
    values: ['2026-12-06T04:00:00Z', '', '3주차', '', '예시이름', '010-0000-0001', '여', '', '남군', '보배(남군)'] };
  const result = app.context.processAttendanceRows_([third], { dryRun: false });
  assert.equal(result.updated, 1);
  assert.deepEqual(sheet.rows[1].slice(2, 4), ['남', '보배'], '새 편성의 군·팀으로 갱신');
  assert.deepEqual(sheet.rows[1].slice(7, 10), ['2026-11-22', '2026-11-29', '2026-12-06'], '1·2주차 날짜 보존');
  const again = app.context.processAttendanceRows_([third], { dryRun: false });
  assert.equal(again.updated, 0, '같은 3주차 응답을 다시 처리해도 중복 기록하지 않는다');
}

// 4. 집중교육 출석 반영: 새 편성의 군 글자도 확인된 군으로 받는다. 이전 편성의 글자도 지우지 않는다.
{
  const app = load('education-project/교육 출석 현황 업데이트.gs');
  vm.runInContext(readFile('education-project', '집중교육 출석 현황 업데이트.gs'), app.context);
  app.context.readOrgConfiguration_ = () => config;
  app.context.findOrgGroup_ = findOrgGroup;
  const intensive = [
    ['1-1', '예군', '가예', '새예군', '010-1111-2222', 'O'],
    ['1-1', '조군', '보배', '옛조군', '010-3333-4444', 'O']
  ];
  let written;
  app.context.SpreadsheetApp.openById = () => ({
    getSheetByName: () => ({
      getLastRow: () => 3, getLastColumn: () => 6,
      getRange: () => ({ getValues: () => intensive, getDisplayValues: () => intensive })
    })
  });
  app.context.getEducationMasterSheet_ = () => ({
    getLastRow: () => 1, getLastColumn: () => 13, getMaxRows: () => 10,
    getRange: () => ({ setValues: rows => { written = rows; } })
  });
  app.context.writeEducationLog_ = () => {};
  const result = app.context.syncIntensiveTraining_({ dryRun: false });
  assert.equal(result.added, 2);
  const byName = name => written.find(row => row[4] === name);
  assert.deepEqual(Array.from(byName('새예군').slice(2, 4)), ['예', '가예'], '새 편성의 예군은 확인된 군');
  assert.deepEqual(Array.from(byName('옛조군').slice(2, 4)), ['조', '보배'], '이전 편성의 조군 값도 지우지 않는다');
}

// 4-1. 일반 교육 반영의 군 판정은 그대로다. 제출 시각에 적용된 편성이 없는 응답은 현재 설정의 군을 승인하지 않는다.
{
  const app = load('education-project/교육 출석 현황 업데이트.gs');
  app.context.readOrgConfiguration_ = () => config;
  const pair = app.context.educationAffiliationPair_('예군', '가예(예군)', null);
  assert.equal(pair.confirmed, false, '적용 이전 응답의 예군은 확인된 소속이 아니다');
  assert.equal(app.context.educationAffiliationPair_('조군', '보배(조군)', null).confirmed, true, '2026 응답은 그대로 확인된다');
}

// 4-2. 설정을 읽다 실패해도 집중교육 신규 참석자 반영은 기존 판정으로 계속된다.
{
  const app = load('education-project/교육 출석 현황 업데이트.gs');
  vm.runInContext(readFile('education-project', '집중교육 출석 현황 업데이트.gs'), app.context);
  app.context.readOrgConfiguration_ = () => { throw new Error('군·팀 적용 이력 탭을 확인해 주세요.'); };
  assert.equal(app.context.isValidIntensiveGroup_('조'), true);
  assert.equal(app.context.isValidIntensiveGroup_('예'), false);
  assert.equal(app.context.isValidIntensiveGroup_(''), false);
}

// 5. 등록 현황판: 새 편성의 9개 군이 군 순서대로 열이 된다.
{
  const app = load('registration-project/등록새가족-군현황 자동 배치.gs');
  app.context.findOrgGroup_ = findOrgGroup;
  const layout = app.context.createDashboardLayout_(config);
  assert.deepEqual(Array.from(layout.groupOrder), org.groups.map(group => group.key));
  assert.equal(layout.columns, 9 + 5);

  // 2026에 등록한 사람은 시트의 군 글자가 옛 편성 그대로다. 팀 이름으로 새 군을 찾는다.
  const column = (group, team) => app.context.resolveDashboardGroupColumn_(group, '', 4, layout, team);
  const columnOf = key => layout.groupStartColumn + layout.groupOrder.indexOf(key);
  assert.equal(column('신', '가예').column, columnOf('예'), '2026 신군의 가예팀은 2027 예군');
  assert.equal(column('조', '보배').column, columnOf('남'), '2026 조군의 보배팀은 2027 남군');
  assert.equal(column('총', '동행').column, columnOf('남'), '글자가 없어진 군도 팀으로 찾는다');
  assert.equal(column('전', '샤인').column, columnOf('비'), '글자가 같아도 팀이 다른 군으로 옮겨졌으면 팀을 따른다');
  assert.equal(column('임', '주하').column, columnOf('임'), '없어진 팀은 군 글자로 찾는다');
  assert.equal(column('영', '존귀').assigned, false, '없어진 팀이고 글자도 없어진 군이면 미배정');
  assert.equal(column('남', '').column, columnOf('남'), '팀이 없으면 군 글자를 따른다');
  assert.equal(column('조', '').assigned, false, '팀이 없고 없어진 군이면 미배정');
}

// 6. 2027 등록 스프레드시트: 등록 프로젝트와 교육 프로젝트가 같은 새 파일을 본다.
//    2026 파일을 보면 새 회기 작업이 지난 회기 시트를 고친다.
{
  const OLD_2026_REGISTRATION_ID = '1dBO4rhCCadxO-KVBX_Jmg4aDcV9zim_sqM95JKd4Snk';
  const idIn = (dir, file) => {
    const found = /registrationSpreadsheetId: '([^']+)'/.exec(readFile(dir, file));
    assert.ok(found, dir + '/' + file + '에서 등록 스프레드시트 ID를 찾지 못했다');
    return found[1];
  };
  const registrationId = idIn('registration-project', '등록새가족-군현황 자동 배치.gs');
  const educationId = idIn('education-project', '문자 명단 리스트.gs');
  assert.equal(educationId, registrationId, '교육 프로젝트도 등록 프로젝트와 같은 파일을 읽어야 한다');
  assert.notEqual(registrationId, OLD_2026_REGISTRATION_ID, '2026 등록 파일을 가리키면 안 된다');
  const manifest = JSON.parse(readFile('scripts', 'apps-script-projects.json'));
  const entry = manifest.projects.find(project => project.name === 'registration');
  assert.ok(entry && entry.scriptId, '등록 프로젝트의 scriptId가 있어야 한다');
}

console.log('2027 군·팀 편성 검증 통과');
