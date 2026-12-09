// Validates: REQ-ORGSETTINGS-005
// 설정 탭 초안을 2027 편성으로 채우는 메뉴를, 실제 시트 API의 제약(쓰기 범위·크기 일치)을 따르는 모형으로 시험한다.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const fixture = require('./fixtures/org-2027');

const dir = path.join(__dirname, '..', 'attendance-webapp');
const sources = ['OrgConfig.gs', 'OrgAdmin.gs', 'OrgPreset.gs'].map(name => {
  const file = path.join(dir, name);
  assert.ok(fs.existsSync(file), name + '이(가) 필요합니다.');
  return fs.readFileSync(file, 'utf8');
});

// 시트 API처럼 범위를 벗어난 접근과 크기가 맞지 않는 쓰기는 예외를 던진다.
function createSheet(maxRows, maxCols, initial = [], failValidation = false) {
  const grid = initial.map(row => row.slice());
  const validations = [];
  const sheet = {
    inserted: 0,
    validations,
    getMaxRows: () => maxRows,
    getMaxColumns: () => maxCols,
    insertColumnsAfter(after, count) {
      assert.equal(after, maxCols);
      maxCols += count;
    },
    insertRowsAfter(after, count) {
      assert.ok(after >= 1 && after <= maxRows && count >= 1, 'insertRowsAfter 인자 오류');
      maxRows += count; sheet.inserted += count;
    },
    getLastRow() {
      let last = 0;
      grid.forEach((row, index) => { if (row.some(value => value !== '' && value !== undefined)) last = index + 1; });
      return last;
    },
    setFrozenRows() {}, setColumnWidth() {}, hideColumns() {}, activate() {},
    getRange(a, b, c, d) {
      let row, column, height = 1, width = 1;
      if (typeof a === 'string') {
        const m = /^([A-Z])(\d+)$/.exec(a);
        assert.ok(m, 'A1 표기 오류: ' + a);
        column = m[1].charCodeAt(0) - 64; row = Number(m[2]);
      } else { row = a; column = b; if (c !== undefined) height = c; if (d !== undefined) width = d; }
      if (row < 1 || column < 1 || height < 1 || width < 1 || row + height - 1 > maxRows || column + width - 1 > maxCols) {
        throw new Error('범위가 시트 크기를 벗어났습니다: ' + [row, column, height, width]);
      }
      const range = {
        row, column, height, width,
        getValues: () => Array.from({length: height}, (_, y) =>
          Array.from({length: width}, (_, x) => grid[row - 1 + y]?.[column - 1 + x] ?? '')),
        getValue: () => range.getValues()[0][0],
        setValues(values) {
          if (values.length !== height || values.some(line => line.length !== width)) {
            throw new Error('데이터의 크기가 범위의 크기와 다릅니다.');
          }
          values.forEach((line, y) => {
            while (grid.length < row + y) grid.push([]);
            line.forEach((value, x) => { grid[row - 1 + y][column - 1 + x] = value; });
          });
          return range;
        },
        setValue: value => range.setValues([[value]]),
        clearContent() {
          for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
            if (grid[row - 1 + y]) grid[row - 1 + y][column - 1 + x] = '';
          }
          return range;
        },
        setDataValidation(rule) {
          if (failValidation) throw new Error('데이터 확인 규칙을 쓸 수 없습니다.');
          validations.push({row, column, height, width, type: rule.type}); return range; },
        setFontWeight: () => range, setBackground: () => range
      };
      return range;
    }
  };
  return sheet;
}

function setup(options = {}) {
  const owner = 'owner@example.test';
  const draftRows = options.draftRows || [
    ['군·팀 설정'], ['편집 회기', 2026], ['적용 상태', '초안'], ['현재 적용'], ['편집 방법'], [],
    ['군 약칭', '군 이름', '순서', '보고 담당자 메일', '사용', '', '소속 군', '팀 이름', '순서', '사용', '군 식별 코드']
  ];
  const tabs = new Map([
    ['군·팀 설정', createSheet(options.maxRows || 22, 12, draftRows, options.failValidation)],
    ['_군팀_적용이력', createSheet(50, 4, [['버전', '적용 시각 UTC', '회기', '설정']].concat(options.history || []))],
    ['_군팀_적용작업', createSheet(5, 1, options.job ? [[JSON.stringify(options.job)]] : [])]
  ]);
  const book = {
    getId: () => 'book',
    getSheetByName: name => tabs.get(name) || null,
    getOwner: () => ({getEmail: () => owner})
  };
  const alerts = [];
  const state = {answer: 'YES'};
  const context = vm.createContext({
    SpreadsheetApp: {
      getActiveSpreadsheet: () => book, openById: () => book, flush() {},
      newDataValidation: () => {
        const rule = {};
        const builder = {
          requireCheckbox() { rule.type = 'checkbox'; return builder; },
          requireValueInRange() { rule.type = 'range'; return builder; },
          requireValueInList() { rule.type = 'list'; return builder; },
          setAllowInvalid() { return builder; },
          build: () => rule
        };
        return builder;
      },
      getUi: () => ({
        ButtonSet: {YES_NO: 'YES_NO', OK: 'OK'}, Button: {YES: 'YES', NO: 'NO', OK: 'OK'},
        alert: (...args) => { alerts.push(args); return args.length >= 3 ? state.answer : 'OK'; }
      })
    },
    PropertiesService: {getScriptProperties: () => ({getProperty: key => key === 'ORG_SETTINGS_SPREADSHEET_ID' ? 'book' : ''})},
    LockService: {getScriptLock: () => ({tryLock: () => true, releaseLock() {}})},
    Session: {getActiveUser: () => ({getEmail: () => options.actor || owner})},
    Drive: {Permissions: {list: () => ({permissions: [{type: 'user'}]})}},
    ATTENDANCE_APP: {sheetName: '설문지 응답 시트1', legacyTeams: {}}
  });
  sources.forEach(source => vm.runInContext(source, context));
  const call = code => vm.runInContext(code, context);
  const draft = tabs.get('군·팀 설정');
  // 값이 있는 마지막 행까지만 비교한다(실패 뒤에도 늘어난 빈 행은 남을 수 있다).
  const snapshot = () => JSON.stringify(draft.getRange(1, 1, Math.max(1, draft.getLastRow()), 12).getValues());
  return {call, tabs, alerts, state, snapshot, draft};
}

// 편성표와 코드가 같은 값을 가진다.
{
  const {call} = setup();
  const preset = JSON.parse(call('JSON.stringify(ORG_PRESET_2027)'));
  assert.equal(preset.term, 2027);
  assert.deepEqual(preset.groups.map(g => [g.key, g.label, g.teams]), fixture.groups.map(g => [g.key, g.label, g.teams]));
  assert.ok(preset.groups.every(g => !g.recipient), '편성표에는 담당자 메일을 두지 않는다');
}

// 2026 초안(군 3개, 사용자가 메일을 적은 행 포함)을 2027로 채운다. 행 수가 모자라면 늘린다.
const oldDraft = [
  ['군·팀 설정'], ['편집 회기', 2026], ['적용 상태', '초안'], ['현재 적용'], ['편집 방법'], [],
  ['군 약칭', '군 이름', '순서', '보고 담당자 메일', '사용', '', '소속 군', '팀 이름', '순서', '사용', '군 식별 코드', '예배'],
  ['신', '신군', 1, 'sin-old@example.test', true, '', '신군', '옛신팀', 1, true, '신'],
  ['조', '조군', 2, 'jo-old@example.test', true, '', '신군', '옛신팀둘', 2, true, ''],
  ['예', '예군', 3, 'ye-typed@example.test', true, '', '조군', '옛조팀', 1, true, 'ye-id']
];
{
  const t = setup({draftRows: oldDraft, maxRows: 10});
  t.call('fillOrgSettingsWith2027()');
  assert.ok(t.draft.inserted > 0, '2027 편성(군 9·팀 41)을 담으려면 행을 늘려야 한다');
  const draft = JSON.parse(t.call('JSON.stringify(readOrgDraft_(orgAdminContext_()))'));
  assert.equal(draft.term, 2027);
  assert.deepEqual(draft.groups.map(g => [g.key, g.label, g.teams]), fixture.groups.map(g => [g.key, g.label, g.teams]));
  assert.equal(draft.groups.reduce((sum, g) => sum + g.teams.length, 0), 41);
  const byKey = Object.fromEntries(draft.groups.map(g => [g.key, g]));
  assert.equal(byKey['신'].recipient, 'sin-old@example.test', '같은 군 약칭이면 적어 둔 메일을 이어받는다');
  assert.equal(byKey['예'].recipient, 'ye-typed@example.test');
  assert.equal(byKey['예'].id, 'ye-id', '같은 군의 식별 코드를 보존한다');
  assert.ok(!byKey['조'], '2027에 없는 군은 사라진다');
  assert.ok(draft.groups.filter(g => !['신', '예'].includes(g.key)).every(g => g.recipient === ''));
  assert.equal(t.draft.getRange('B2').getValue(), 2027);
  assert.match(String(t.draft.getRange('B3').getValue()), /2027/);
  assert.ok(!/옛신팀|옛조팀/.test(t.snapshot()), '옛 초안의 흔적이 남지 않는다');
  // 체크박스는 사용 열(E, J), 군 선택 목록은 소속 군 열(G)에 걸린다.
  assert.deepEqual(t.draft.validations.map(v => [v.type, v.column, v.row]), [['list', 12, 8], ['checkbox', 5, 8], ['checkbox', 10, 8], ['range', 7, 8]]);
  const teamServices = draft.groups.flatMap(group => Object.values(group.teamServices));
  assert.equal(teamServices.filter(value => value === 5).length, 17);
  assert.equal(teamServices.filter(value => value === 4).length, 24);
  assert.equal(byKey['운'].teamServices['사도'], 4);
  assert.equal(byKey['임'].teamServices['예사'], 5);
  assert.equal(byKey['전'].teamServices['모어'], 5);
  // 확인 창은 한 번 묻고, 끝난 뒤 안내가 나간다.
  assert.equal(t.alerts.filter(a => a.length >= 3).length, 1);
  assert.ok(t.alerts.some(a => a.length === 1 && /9/.test(a[0]) && /41/.test(a[0])));
  // 다시 실행해도 같은 결과다.
  const once = t.snapshot();
  t.call('fillOrgSettingsWith2027()');
  assert.equal(t.snapshot(), once);
}

// 확인 창에서 아니라고 하면 아무것도 바꾸지 않는다.
{
  const t = setup({draftRows: oldDraft, maxRows: 10});
  t.state.answer = 'NO';
  const before = t.snapshot();
  t.call('fillOrgSettingsWith2027()');
  assert.equal(t.snapshot(), before);
  assert.equal(t.draft.inserted, 0);
  assert.equal(t.draft.validations.length, 0);
}

// 이미 2027 회기가 적용되어 있으면 초안을 바꾸지 않는다.
{
  const applied = {id: 'v2027', term: 2027, groups: [{key: '신', label: '신군', recipient: '', teams: ['가예']}]};
  const t = setup({draftRows: oldDraft, maxRows: 10,
    history: [['v2027', '2026-12-01T00:00:00.000Z', 2027, JSON.stringify(applied)]]});
  const before = t.snapshot();
  assert.throws(() => t.call('fillOrgSettingsWith2027()'), /2027/);
  assert.equal(t.snapshot(), before);
}

// 2026 회기가 적용되어 있어도 채울 수 있다.
{
  const applied = {id: 'v2026', term: 2026, groups: [{key: '신', label: '신군', recipient: '', teams: ['가예']}]};
  const t = setup({draftRows: oldDraft, maxRows: 10,
    history: [['v2026', '2026-01-01T00:00:00.000Z', 2026, JSON.stringify(applied)]]});
  t.call('fillOrgSettingsWith2027()');
  const draft = JSON.parse(t.call('JSON.stringify(readOrgDraft_(orgAdminContext_()))'));
  assert.equal(draft.groups.length, 9);
}

// 중단한 적용이 있으면 채우지 않는다.
{
  const t = setup({draftRows: oldDraft, maxRows: 10, job: {phase: 'form'}});
  const before = t.snapshot();
  assert.throws(() => t.call('fillOrgSettingsWith2027()'), /중단한 적용/);
  assert.equal(t.snapshot(), before);
}

// 설정 탭이 없으면 먼저 준비하라고 알린다.
{
  const t = setup();
  t.tabs.delete('군·팀 설정');
  assert.throws(() => t.call('fillOrgSettingsWith2027()'), /설정 탭을 먼저 준비/);
}

// 쓰기 전 검증: 같은 약칭의 행이 둘이면 시트를 바꾸지 않고 알린다.
{
  const rows = oldDraft.concat([['신', '다른신군', 4, '', true, '', '신군', '또옛팀', 2, true, '']]);
  const t = setup({draftRows: rows, maxRows: 12});
  const before = t.snapshot();
  assert.throws(() => t.call('fillOrgSettingsWith2027()'), /같은 군 약칭\(신\)/);
  assert.equal(t.snapshot(), before);
  assert.equal(t.draft.inserted, 0);
}

// 쓰기 전 검증: 이어받은 식별 코드가 다른 군과 겹치면 시트를 바꾸지 않는다.
{
  const rows = oldDraft.map(row => row[0] === '신' ? row.slice(0, 10).concat(['임']) : row);
  rows.push(['임', '임군', 5, '', true, '', '임군', '옛임팀', 1, true, '임']);
  const t = setup({draftRows: rows, maxRows: 12});
  const before = t.snapshot();
  assert.throws(() => t.call('fillOrgSettingsWith2027()'), /중복/);
  assert.equal(t.snapshot(), before);
  assert.equal(t.draft.getRange('B2').getValue(), 2026);
  assert.equal(t.draft.validations.length, 0, '검증에 걸리면 시트에 아무것도 쓰지 않는다');
}

// 사용을 꺼 둔 행의 메일과 식별 코드는 이어받지 않는다.
{
  const rows = oldDraft.map(row => row[0] === '신' ? row.map((v, i) => i === 4 ? false : v) : row);
  const t = setup({draftRows: rows, maxRows: 10});
  t.call('fillOrgSettingsWith2027()');
  const draft = JSON.parse(t.call('JSON.stringify(readOrgDraft_(orgAdminContext_()))'));
  assert.equal(draft.groups.find(g => g.key === '신').recipient, '');
  assert.equal(t.draft.getRange(10, 11).getValue(), '', '사용을 끈 행의 식별 코드도 이어받지 않는다');
  assert.equal(draft.groups.find(g => g.key === '예').recipient, 'ye-typed@example.test');
}

// 식별 코드는 적용 이력으로 정한다: 이어받을 코드가 없으면 K열을 비워 두고, 적용 때 이력의 코드가 붙는다.
{
  const applied = {id: 'v2026', term: 2026, groups: [{id: 'g-sin', key: '신', label: '신군', recipient: '', teams: ['가예']}]};
  const t = setup({draftRows: oldDraft.map(row => row[0] === '신' ? row.slice(0, 10).concat(['']) : row), maxRows: 10,
    history: [['v2026', '2026-01-01T00:00:00.000Z', 2026, JSON.stringify(applied)]]});
  t.call('fillOrgSettingsWith2027()');
  assert.equal(t.draft.getRange(10, 11).getValue(), '', '이어받은 코드가 없으면 비워 둔다(약칭으로 채우지 않는다)');
  const draft = JSON.parse(t.call('JSON.stringify(readOrgDraft_(orgAdminContext_()))'));
  assert.equal(draft.groups.find(g => g.key === '신').id, 'g-sin');
}

// 적용 이력만으로 이전 군을 하나로 못 찾으면(약칭과 이름이 서로 다른 군을 가리킴) 시트를 바꾸지 않는다.
{
  const applied = {id: 'v2026', term: 2026, groups: [
    {id: 'a', key: '신', label: '조군', recipient: '', teams: ['가예']},
    {id: 'b', key: '조', label: '신군', recipient: '', teams: ['보배']}]};
  const t = setup({draftRows: oldDraft.map(row => row[0] === '신' ? row.slice(0, 10).concat(['']) : row), maxRows: 10,
    history: [['v2026', '2026-01-01T00:00:00.000Z', 2026, JSON.stringify(applied)]]});
  const before = t.snapshot();
  assert.throws(() => t.call('fillOrgSettingsWith2027()'), /하나로 찾지 못했습니다/);
  assert.equal(t.snapshot(), before);
  assert.equal(t.draft.validations.length, 0);
  assert.equal(t.draft.inserted, 0);
}

// 2027 적용 이력이 있으면 그 뒤 2026으로 복원해 현재 유효한 배치가 2026이어도 채우지 않는다.
{
  const v27 = {id: 'v27', term: 2027, groups: [{id: 'x', key: '신', label: '신군', recipient: '', teams: ['가예']}]};
  const v26 = {id: 'v26b', term: 2026, groups: [{id: 'x', key: '신', label: '신군', recipient: '', teams: ['가예']}]};
  const t = setup({draftRows: oldDraft, maxRows: 10, history: [
    ['v27', '2026-12-01T00:00:00.000Z', 2027, JSON.stringify(v27)],
    ['v26b', '2026-12-02T00:00:00.000Z', 2026, JSON.stringify(v26)]]});
  const before = t.snapshot();
  assert.throws(() => t.call('fillOrgSettingsWith2027()'), /2027 회기 이후/);
  assert.equal(t.snapshot(), before);
}

// 시트 쓰기가 도중에 실패하면 원래 초안(값·회기·상태)으로 되돌린다.
{
  const t = setup({draftRows: oldDraft, maxRows: 10, failValidation: true});
  const before = t.snapshot();
  assert.throws(() => t.call('fillOrgSettingsWith2027()'), /되돌렸습니다/);
  assert.equal(t.snapshot(), before);
  assert.equal(t.draft.getRange('B2').getValue(), 2026);
  assert.equal(t.draft.getRange('B3').getValue(), '초안');
}

// 권한이 없으면 확인 창을 띄우지 않고 거절한다.
{
  const t = setup({draftRows: oldDraft, maxRows: 10, actor: 'outsider@example.test'});
  assert.throws(() => t.call('fillOrgSettingsWith2027()'), /권한/);
  assert.equal(t.alerts.length, 0);
}

// 공용 초안 쓰기(다음 회기 복사·이전 배치 복원이 쓴다)는 식별 코드가 비면 약칭을 쓰고, 채우기 메뉴만 비워 둔다.
{
  const t = setup();
  const config = '{term: 2027, groups: [{key: "신", label: "신군", recipient: "", teams: ["가예"], id: ""}, {key: "조", label: "조군", recipient: "", teams: ["보배"], id: "g-jo"}]}';
  const ids = flag => JSON.parse(t.call('JSON.stringify(orgDraftRows_(' + config + (flag ? ', true' : '') + ').values.map(row => row[10]))'));
  assert.deepEqual(ids(false), ['신', 'g-jo']);
  assert.deepEqual(ids(true), ['', 'g-jo']);
}

// 메뉴에 항목이 있다.
assert.match(fs.readFileSync(path.join(dir, 'OrgAdmin.gs'), 'utf8'),
  /addItem\('2027 편성으로 초안 채우기', 'fillOrgSettingsWith2027'\)/);

console.log('2027 편성 초안 채우기 검사 통과');
