// Validates: REQ-MAILROUTING-009, REQ-MAILROUTING-010, REQ-MAILROUTING-011
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {load} = require('./helpers/fake-sheets');
const source = fs.readFileSync(path.join(__dirname,'../contact-admin/CompletionMailScope.gs'),'utf8');
const scope = {mailRouteText_:v=>String(v ?? '').trim(),
  mailRouteDigest_:v=>crypto.createHash('sha256').update(v).digest('hex')};
vm.runInNewContext(source,scope);
const current = scope.completionMailScope_(null,2027,['예','전']);
const next = scope.completionMailScope_(null,2028,['예','전']);
assert.equal(scope.isCompletionMailScope_(current),true);
assert.notEqual(current.version,next.version);
assert.notEqual(current.groups[0].id,next.groups[0].id);
assert.equal(scope.isCompletionMailScope_({...current,version:'bad'}),false);
assert.equal(scope.isCompletionMailScope_(scope.completionMailScope_(null,2027,['예','예'])),false);
const online = load('online-registration/OnlineRecipientRouting.gs').context;
online.normalizeOpsContact_ = (_kind,value) => /@example\.invalid$/.test(value) ? value : '';
const legacy = ['legacy@example.invalid'];
assert.deepEqual(Array.from(online.onlineRegistrationTargets_(null,legacy)),legacy);
assert.deepEqual(Array.from(online.onlineRegistrationTargets_({state:'미연결',to:[]},legacy)),legacy);
assert.deepEqual(Array.from(online.onlineRegistrationTargets_({state:'적용',to:['new@example.invalid']},legacy)),['new@example.invalid']);
assert.equal(online.onlineRegistrationTargets_({state:'발송 중지',to:[]},legacy).length,0);
assert.throws(()=>online.onlineRegistrationTargets_({state:'적용',to:[]},legacy),/수신자/);
const report = load('online-registration/Code.gs');
const sent = [];
const rows = [['시간','부서','조치','공개 열','숨김 열'],
  ['2026-02-03','청년부 연결을 원합니다.','','통과','비밀값'],
  ['2025-11-11','청년부 연결을 원합니다.','','옛 응답','비밀값'],
  ['2026-02-03','청년부 연결을 원합니다.','완료','처리된 응답','비밀값'],
  ['2026-02-03','기타','','다른 응답','비밀값']];
report.context.SpreadsheetApp.getActiveSpreadsheet = () => ({
  getUrl:()=>'https://example.invalid/',getSheetByName:name=>name === '2025.1.1~' && {
    getDataRange:()=>({getValues:()=>rows}),isColumnHiddenByUser:index=>index===5
  }
});
report.context.Utilities = {formatDate:()=> '2026-12-08'};
report.context.deliverOnlineRegistration_ = (routing,slot,message) => sent.push({routing,slot,message});
report.context.readOnlineRegistrationRouting_ = () => ({routing:{version:'v2'},recipients:['new@example.invalid']});
report.context.sendWeeklyNewFamilyReport();
assert.equal(sent.length,1);
assert.equal(sent[0].message.to,'new@example.invalid');
assert.equal(sent[0].slot,'2026-12-08');
assert.ok(sent[0].message.subject.endsWith('(2026-12-08)'));
assert.match(sent[0].message.htmlBody,/통과/);
assert.doesNotMatch(sent[0].message.htmlBody,/옛 응답|처리된 응답|다른 응답|비밀값/);
report.context.readOnlineRegistrationRouting_ = () => ({routing:{version:'v2'},recipients:[]});
report.context.sendWeeklyNewFamilyReport();
assert.equal(sent.length,1);
const help=load('contact-admin/NotificationHelp.gs').context;
assert.match(JSON.stringify(help.notificationHelpRows_()),/새가족교육 수료현황/);
const dialog=fs.readFileSync(path.join(__dirname,'../contact-admin/ContactAdminDialog.html'),'utf8');
assert.match(dialog,/관리용 메모\(선택\)/);
console.log('온라인 등록, 군별 수료 범위, 시트 사용법 검증 통과');
