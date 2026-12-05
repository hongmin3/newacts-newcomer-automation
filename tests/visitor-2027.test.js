// Validates: REQ-VISITOR-001, REQ-VISITOR-003, REQ-VISITOR-004
// 2027 방문 반영: 시작일 경계, 행사 집계 끄기·켜기, 연도 없는 날짜의 연도를 확인한다.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '..');
const read = name => fs.readFileSync(path.join(root, 'registration-project', name), 'utf8');
const base = read('등록새가족-군현황 자동 배치.gs');
const completion = read('등록 새가족 새가족교육 수료현황 자동화.gs');
const visitorSource = read('하반기 방문 관리.gs');
const menuSource = read('메뉴·검토·사용법.gs');
const header = ['', '날짜', '부', '군', '팀', '방문자 이름', '성별', '나이', '주소', '핸드폰', '인도자', '문화행축', '중복', '등록여부', '구분/비고'];
const regHeader = ['No.', '날짜', '예배', '군', '팀', '새신자', '성별', '생년월일', '주소', '핸드폰', '인도자', '순', '기등록', '등록경로', '비고'];
const reg = (name, phone, date) => [1, date, '4', '예', '시험팀', name, '여', '20000102', '시험주소', phone, '시험인도자', '', '', '관계', ''];
const visit = (name, phone, date, group = '예', culture = '') => [1, date, '5', group, '기존팀', name, '여', 24, '기존주소', phone, '기존인도자', culture, '', '', ''];

function sheet(rows, name) {
  const data = rows.map(r => r.slice()); const writes = []; const clears = [];
  return { data, writes, clears, name, getName: () => name, getSheetId: () => 1,
    getLastRow: () => data.length, getMaxRows: () => 1500,
    getLastColumn: () => Math.max(...data.map(r => r.length)),
    insertRowsAfter: () => { throw Error('fixture에는 빈 행이 충분하다'); },
    getRange(r, c, h = 1, w = 1) {
      const values = formulas => Array.from({ length: h }, (_, i) => Array.from({ length: w }, (_, j) => {
        const v = data[r - 1 + i]?.[c - 1 + j] ?? '';
        const f = typeof v === 'string' && v.startsWith('=');
        return formulas ? (f ? v : '') : (f ? '' : v);
      }));
      const range = { getValues: () => values(false), getFormulas: () => values(true),
        setValues(v) { writes.push({ r, c, h, w }); v.forEach((row, i) => row.forEach((x, j) => { data[r - 1 + i] ||= []; data[r - 1 + i][c - 1 + j] = x; })); return range; },
        setValue(v) { return range.setValues([[v]]); },
        clearContent() { clears.push({ r, c, h, w }); for (let i = 0; i < h; i++) for (let j = 0; j < w; j++) { if (data[r - 1 + i]) data[r - 1 + i][c - 1 + j] = ''; } return range; },
        setNumberFormat() { return range; } };
      return range;
    } };
}

// labels: Q열 군 이름. 설정 탭이 없어 2026 군 목록으로 돌아가는 상황(2027 군 이름이 들어 있음)을 흉내 낸다.
function setup(regs, visitors = [], { now = '2027-01-05T03:00:00Z', labels = ['예', '남', '신', '운', '비', '임', '지', '전', '슬', '합계'], text = source => source } = {}) {
  const registration = sheet([regHeader, ...regs], '등록 새가족');
  const target = sheet([header, ...visitors], '하반기 방문 새가족');
  while (target.data.length < 12) target.data.push([]);
  labels.forEach((g, i) => { target.data[i + 1][16] = g; target.data[i + 1][20] = 53; });
  target.data[0][17] = '선방문'; target.data[0][18] = '문화행축'; target.data[0][19] = '행축당일방문';
  target.data[1][17] = '=SUM(2026옛수식)'; target.data[1][18] = '=SUM(2026옛수식)'; target.data[1][19] = '=SUM(2026옛수식)';
  const props = new Map(); const sent = []; const alerts = [];
  const ui = { ButtonSet: {}, Button: {}, prompt: () => ({}), alert: (...a) => { alerts.push(a); return 'YES'; }, createMenu: () => ({ addItem() { return this; }, addToUi() {} }) };
  const RealDate = Date;
  class FixedDate extends RealDate { constructor(...a) { super(...(a.length ? a : [now])); } }
  const ss = { getSheetByName: n => n === registration.name ? registration : n === target.name ? target : null };
  const context = { console, Date: FixedDate,
    SpreadsheetApp: { openById: () => ss, getUi: () => ui },
    PropertiesService: { getScriptProperties: () => ({ getProperty: k => props.get(k) || null, setProperty: (k, v) => props.set(k, v), deleteProperty: k => props.delete(k) }) },
    LockService: { getScriptLock: () => ({ tryLock: () => true, waitLock() {}, releaseLock() {} }) },
    MailApp: { sendEmail: x => sent.push(x) },
    Utilities: { formatDate(date, zone, format) {
      const p = new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(date);
      const get = t => p.find(x => x.type === t).value;
      return format === 'M/d' ? `${+get('month')}/${+get('day')}` : `${get('year')}-${get('month')}-${get('day')}`;
    } } };
  vm.createContext(context);
  vm.runInContext(text(base) + '\n' + text(completion) + '\n' + text(visitorSource) + '\n' + text(menuSource), context);
  return { run: e => vm.runInContext(e, context), target, registration, sent, alerts };
}

// 1. 시작일: 2026-12-31 등록은 제외, 2027-01-01 등록은 포함한다. 연도 없는 날짜는 2027로 읽는다.
{
  const f = setup([reg('작년', '01011110001', '2026-12-31'), reg('첫날', '01011110002', '2027-01-01'), reg('텍스트', '01011110003', '1/3')]);
  const plan = f.run('syncRegisteredToVisited_({dryRun:true})');
  assert.equal(f.run('REGISTRATION_AUTOMATION.visitorStartDate'), '2027-01-01');
  assert.equal(plan.period.start, '2027-01-01');
  assert.equal(plan.added, 2, '2026-12-31은 반영하지 않는다');
  const names = Array.from(plan.addedDetails || [], d => d.name).sort();
  assert.deepEqual(names, ['첫날', '텍스트']);
}

// 2. 행사 집계는 꺼져 있다. 설정 탭이 없어 2027 군 이름이 Q열에 있어도 멈추지 않고, R:T 옛 수식은 지운다.
{
  const f = setup([reg('첫날', '01011110002', '2027-01-01')], [visit('문화', '01011110009', '2027-01-02', '예', 'O')]);
  assert.equal(f.run('VISITOR_CAMPAIGN.enabled'), false);
  const result = f.run('syncRegisteredToVisited_({dryRun:false})');
  assert.equal(result.added, 1);
  assert.equal(result.campaign.previsit, 0); assert.equal(result.campaign.event, 0);
  assert.equal(result.campaign.culture, 1, '설정 탭 연결 전 2027 군(예)의 문화행축도 센다');
  assert.equal(result.campaign.unassigned, 0, '꺼져 있으면 군 확인 대상으로 보내지 않는다');
  assert.ok(f.target.clears.some(c => c.c === 18 && c.w === 3 && c.r === 2), 'R2:T 아래를 지운다');
  [1, 2, 10].forEach(i => [17, 18, 19].forEach(col => assert.equal(f.target.data[i][col], '', 'R:T는 비어 있다')));
  assert.equal(f.target.data[1][16], '예', 'Q열 군 이름은 보존한다');
  assert.equal(f.target.data[1][20], 53, 'U열 목표는 보존한다');
  assert.equal(f.target.data[0][17], '선방문', '1행 머리글은 보존한다');
  const text = f.run('visitorSummaryText_(' + JSON.stringify({ period: { start: '2027-01-01', end: '' }, added: 1, updated: 0, review: [], summary: { records: 2, registered: 1, unregistered: 1, groups: { 예: 2 } }, campaign: { previsit: 0, culture: 1, event: 0, unassigned: 0 } }) + ')');
  assert.doesNotMatch(text, /선방문/); assert.doesNotMatch(text, /10\/31/);
  assert.match(text, /행사 집계 꺼짐/); assert.match(text, /문화행축 1건/);
}

// 2-1. 시트 메뉴(지금 반영하기·미리보기) 알림에도 행사 집계 꺼짐을 적는다.
{
  const f = setup([]);
  const alert = f.run("registrationMenuAlertText_('지금 반영하기 완료', {dashboard:{}, visitors:{added:0, updated:0}}, [])");
  assert.match(alert, /행사 집계: 꺼짐/);
}

// 3. 미리보기는 R:T를 지우지 않는다. 꺼짐 상태의 집계 메뉴는 시트를 바꾸지 않는다.
{
  const f = setup([reg('첫날', '01011110002', '2027-01-01')]);
  f.run('syncRegisteredToVisited_({dryRun:true})');
  assert.equal(f.target.clears.length, 0); assert.equal(f.target.writes.length, 0);
  const result = f.run('updateVisitorCampaignSummaryMenu()');
  assert.equal(f.target.writes.length, 0); assert.equal(f.target.clears.length, 0);
  assert.ok(result.disabled); assert.match(f.alerts[0].join(' '), /꺼져 있/);
}

// 4. 켜면(2027 행사 날짜를 적으면) 연도 없는 날짜는 2027로 읽고 수식도 2027을 쓴다. 꺼짐 상태와 달리 Q열 군 목록 검사도 한다.
{
  const enable = s => s.replace(/enabled: false,\s*firstDate: '',\s*secondDate: ''/, "enabled: true, firstDate: '2027-10-30', secondDate: '2027-10-31'");
  const f = setup([], [visit('앞', '01011110010', '2027-10-01'), visit('토', '01011110011', '2027-10-30'), visit('텍스트', '01011110012', '10/31')],
    { now: '2027-11-01T03:00:00Z', text: enable });
  f.target.data[1][16] = '예';
  // 꺼짐 상태에서 검사하지 않던 Q열 군 목록 검사가 켜지면 다시 작동한다(2026 군 목록과 다르면 멈춘다).
  assert.throws(() => f.run('syncRegisteredToVisited_({dryRun:true})'), /Q열/);
  const g = setup([], [visit('앞', '01011110010', '2027-10-01'), visit('토', '01011110011', '2027-10-30'), visit('텍스트', '01011110012', '10/31')],
    { now: '2027-11-01T03:00:00Z', text: s => enable(s).replace(/visitorStartDate: '2027-01-01'/, "visitorStartDate: '2027-01-01'"), labels: ['신', '조', '명', '총', '영', '석', '전', '슬', '임', '합계'] });
  g.target.data.slice(1, 4).forEach((row, i) => { row[3] = '신'; });
  const result = g.run('syncRegisteredToVisited_({dryRun:false})');
  assert.equal(result.campaign.previsit, 1); assert.equal(result.campaign.event, 2);
  assert.ok(g.target.data[1][19].includes('DATE(2027,10,30)') && g.target.data[1][19].includes('DATE(2027,10,31)'));
  assert.ok(g.target.data[1][17].includes('"2027/"'), '연도 없는 날짜는 2027로 읽는 수식');
  assert.ok(!g.target.data[1][17].includes('"2026/"'));
}

console.log('2027 방문 반영·행사 집계 끄기·켜기 검증 통과');
