// Validates: REQ-MAILROUTING-006, REQ-MAILROUTING-007, REQ-MAILROUTING-008
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');
const { load, spreadsheet } = require('./helpers/fake-sheets');
const app = load('contact-admin/ContactAdmin.gs');
for (const source of ['attendance-webapp/OpsContacts.gs', 'attendance-webapp/MailRouting.gs',
  'contact-admin/CompletionMailScope.gs', 'contact-admin/NotificationHelp.gs']) {
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', source), 'utf8'), app.context);
}
const normalize = value => JSON.parse(JSON.stringify(value));
const org = {id: 'org27', term: 2027, groups: [
  {id: 'stable', key: '신', label: '새 표시'},
  {id: 'new', key: '예', label: '예군'},
  {id: 'reused-name', key: '다', label: '이전 군'}
]};
const prior = {format: 2, version: 'p1', term: 2026, orgVersion: 'org26',
  groups:[{id:'stable',key:'신',label:'신군'},{id:'ended',key:'예',label:'이전 군'}],
  routes: {COMPLETION_ARMY: {
    stable: {state:'적용',to:['old@example.com']},
    ended: {state:'적용',to:['retired@example.com']}
  }},
  contacts: {educationAdmins:['edu@example.com'],registrationAdmins:['reg@example.com'],
    testRecipient:['test@example.com'],executivePhones:['010-0000-0000']}};
const annual = normalize(app.context.contactAdminYearPlan_(prior, org));
assert.deepEqual(annual.carried.map(x=>x.id), ['stable']);
assert.deepEqual(annual.added.map(x=>x.id), ['new','reused-name']);
assert.deepEqual(annual.retired.map(x=>x.id), ['ended']);
assert.ok(!annual.added.some(x=>x.addresses?.length));

const contacts = app.context.contactAdminContacts_({
  educationAdmins: 'OPS@EXAMPLE.COM\nops@example.com',
  registrationAdmins: 'reg@example.com',
  testRecipient: 'test@example.com',
  executivePhones: '010 0000 0000'
});
assert.deepEqual(normalize(contacts.educationAdmins), ['ops@example.com']);
assert.deepEqual(normalize(contacts.executivePhones), ['010-0000-0000']);
assert.throws(() => app.context.contactAdminContacts_({...prior.contacts,testRecipient:'a@example.com\nb@example.com'}), /테스트/);
assert.throws(() => app.context.contactAdminContacts_({...prior.contacts,executivePhones:'010??'}), /번호/);
const original = app.context.validateMailRoutes_([], [], org);
const proposal = {contacts: prior.contacts, editors:[
  {key:'SMS_LIST', group:'', state:'적용', values:'sms@example.com', note:'문자 담당'}
]};
const next = normalize(app.context.contactAdminProposal_(original, org, proposal, false));
assert.equal(next.format, 2);
assert.deepEqual(next.routes.SMS_LIST[''].to, ['sms@example.com']);
assert.throws(() => app.context.contactAdminProposal_(original, org, {
    ...proposal, editors: [{...proposal.editors[0], key:'ONLINE_REGISTRATION'}]
  }, false), /연결/);
assert.throws(() => app.context.contactAdminProposal_(original, org, {
    ...proposal, editors: [{...proposal.editors[0], key:'COMPLETION_ARMY', group:'stable'}]
  }, false), /연결/);

const newYear = {
  contacts: prior.contacts, confirmYear: true,
  editors: org.groups.map(g => ({key:'COMPLETION_ARMY',group:g.id,state:'수신자 없음',values:''}))
};
const scope = {...org,version:'scope27'};
const previousSnapshot = {...prior, managedCompletion:true,
  completionScope:{term:2026,version:'scope26',groups:prior.groups}, routes:{...original.routes, ...prior.routes}};
const newSnapshot = normalize(app.context.contactAdminProposal_(previousSnapshot,scope,newYear,true));
assert.equal(newSnapshot.orgVersion,'org26');
assert.equal(newSnapshot.completionScope.version,'scope27');
assert.equal(newSnapshot.routes.COMPLETION_ARMY['reused-name'].state,'수신자 없음');
assert.ok(!newSnapshot.routes.COMPLETION_ARMY.ended);
assert.throws(() => app.context.contactAdminProposal_(previousSnapshot,org,{
  ...newYear, editors:[{...newYear.editors[0],state:'기존 방식'}, ...newYear.editors.slice(1)]
},true), /새 회기/);
assert.throws(() => app.context.contactAdminProposal_(previousSnapshot,org,{
  ...newYear, confirmYear:false, editors:newYear.editors.map(row=>({...row,key:' COMPLETION_ARMY '}))
},true), /새 회기/);
const blockedSettlement = {...previousSnapshot,routes:{...previousSnapshot.routes,
  SETTLEMENT_ARMY:{stable:{state:'적용',to:['settlement@example.com']}}}};
const commonOnly = normalize(app.context.contactAdminProposal_(blockedSettlement,org,proposal,true));
assert.equal(commonOnly.orgVersion,'org26');
assert.equal(commonOnly.routes.SETTLEMENT_ARMY.stable.state,'적용');
const moveWithSettlement = normalize(app.context.contactAdminProposal_(blockedSettlement,scope,newYear,true));
assert.equal(moveWithSettlement.routes.SETTLEMENT_ARMY.stable.state,'적용');
assert.throws(() => app.context.contactAdminProposal_({...previousSnapshot,managedCompletion:false,
  completionScope:undefined},scope,{...newYear,confirmYear:false},true),/새 회기/);
const restoreLegacy = {completionScope:scope,routes:{COMPLETION_ARMY:{stable:{state:'기존 방식',to:[]}},
  ONLINE_REGISTRATION:{'':{state:'미연결',to:[]}}}};
const stable = {key:'COMPLETION_ARMY',group:'stable',connected:true,state:'적용',values:'new@example.com',note:''};
const switched = app.context.contactAdminRestoreEntry_(stable,restoreLegacy,scope.version);
assert.equal(switched.state,'기존 방식');
assert.equal(switched.restoredGroup,true);
assert.equal(app.context.contactAdminRestoreEntry_(stable,restoreLegacy,'older').state,'적용');
const onlineRestore = app.context.contactAdminRestoreEntry_({key:'ONLINE_REGISTRATION',group:'',connected:true,
  state:'발송 중지',values:'',note:''},restoreLegacy,scope.version);
assert.equal(onlineRestore.state,'기존 방식');

const context = app.context;
const client = fs.readFileSync(path.join(__dirname,'../contact-admin/ContactAdminDialog.html'),'utf8');
new vm.Script(client.match(/<script>([\s\S]+)<\/script>/)[1]);
context.Utilities = {
  DigestAlgorithm:{SHA_256:'sha256'}, Charset:{UTF_8:'utf8'}, getUuid:()=>crypto.randomUUID(),
  computeDigest(algorithm,value) { return Array.from(crypto.createHash(algorithm).update(value).digest()); }
};
const cache = new Map();
context.CacheService = {getUserCache:()=>({
  get:key=>cache.get(key), put:(key,value)=>cache.set(key,value), remove:key=>cache.delete(key)
})};
const live = {...original, version:'v1'};
const source = JSON.stringify(original);
const book = spreadsheet('admin',{'_메일_적용본':[
  ['현재 판','v1'],['판','검증합','JSON'],['v1',context.mailRouteDigest_(source),source]
]});
const history = book.getSheetByName('_메일_적용본');
history.appendRow = row => { history.rows.push(row); };
context.SpreadsheetApp.flush = ()=>{};
const readBoundContext = context.contactAdminContext_;
const owner = spreadsheet('owner-only',{
  '_군팀_적용이력':[['판','적용 시각','회기','설정'],
    ['org27',new Date('2026-01-01T00:00:00Z'),2027,JSON.stringify(org)]],
  '_메일_적용본':history.rows,
  '_알림_관리전환':[['CONTACT_ADMIN']],
  '운영 연락처':[['항목','값','사용','메모'],
    ['교육 관리자 메일','edu@example.com',true,''],
    ['등록 관리자 메일','reg@example.com',true,''],
    ['테스트 수신자','test@example.com',true,''],
    ['문자 임원 번호','010-0000-0000',true,'']]
});
owner.getOwner = () => ({getEmail:()=> 'test@example.com'});
context.SpreadsheetApp.getActiveSpreadsheet = () => owner;
context.Session = {getActiveUser:()=>({getEmail:()=> 'someone@example.com'})};
assert.throws(() => readBoundContext(), /소유자만/);
context.Session = {getActiveUser:()=>({getEmail:()=> 'test@example.com'})};
context.Drive = {Permissions:{list:()=>({permissions:[{type:'user',role:'owner'},{type:'anyone',role:'reader'}]})}};
assert.throws(() => readBoundContext(), /공유 범위/);
context.Drive.Permissions.list = () => ({permissions:[{type:'user',role:'owner'}]});
owner.getSheetByName('_알림_관리전환').rows[0][0] = '';
assert.throws(() => readBoundContext(), /전환/);
owner.getSheetByName('_알림_관리전환').rows[0][0] = 'CONTACT_ADMIN';
assert.equal(readBoundContext().contacts.executivePhones.length,1);
context.contactAdminContext_ = () => ({book,actor:'test@example.com',
  current:context.readMailRouteBook_(book,true),org,arm:false,contacts:prior.contacts});
const request = {...proposal, version:live.version, orgVersion:org.id};
const clearPhones = {...request,contacts:{...request.contacts,executivePhones:[]}};
assert.throws(() => context.contactAdminPreview(clearPhones), /확인란/);
assert.ok(context.contactAdminPreview({...clearPhones,confirmNoPhones:true}).changes.some(change => change.after.length === 0));
const confirmation = context.contactAdminPreview(request);
assert.ok(normalize(confirmation.changes).some(change=>change.label==='문자공지 명단'));
const sameAddress = {...request,editors:[{...request.editors[0],values:'edu@example.com'}]};
const detach = normalize(context.contactAdminPreview(sameAddress).changes.find(change=>change.label==='문자공지 명단'));
assert.deepEqual(detach.before,detach.after);
assert.match(detach.beforeState,/기존 방식.*사용/);
assert.equal(detach.afterState,'적용');
const attached = {...normalize(context.contactAdminProposal_(original,org,sameAddress,false)),version:'v1'};
const loadContext = context.contactAdminContext_;
context.contactAdminContext_ = () => ({...loadContext(),current:attached});
const reattach = normalize(context.contactAdminPreview({...sameAddress,
  editors:[{...sameAddress.editors[0],state:'기존 방식'}]}).changes.find(change=>change.label==='문자공지 명단'));
assert.deepEqual(reattach.before,reattach.after);
assert.equal(reattach.beforeState,'적용');
assert.match(reattach.afterState,/기존 방식.*사용/);
context.contactAdminContext_ = loadContext;
assert.throws(() => context.contactAdminApply({...request,contacts:{...request.contacts,
  executivePhones:['010-1111-2222']}},confirmation.token),/미리보기/);
assert.throws(() => context.contactAdminPreview({...request,contacts:{...request.contacts,
  testRecipient:['others@example.com']}}),/소유자/);
const applied = context.contactAdminApply(request,confirmation.token);
assert.equal(history.rows[0][1],applied.version);
assert.equal(context.readMailRouteBook_(book,true).format,2);
assert.equal(history.rows.length,5);
const confirmed = context.readMailRouteBook_(book,true);
const baselineVersion = history.rows[3][0];
history.appendRow(['orphan',history.rows[4][1],history.rows[4][2],new Date()]);
assert.deepEqual(normalize(context.contactAdminHistory_({book,current:confirmed})).map(row=>row.version),[baselineVersion]);
assert.throws(() => context.contactAdminReadArchive_({book,current:confirmed},'orphan'),/적용 이력/);
assert.throws(() => context.contactAdminPreview({...request,version:confirmed.version,restored:'orphan'}),/적용 이력/);
assert.throws(() => context.contactAdminApply(request,confirmation.token),/바뀌었습니다/);
const liveScope = context.completionMailScope_(org);
const connectionBook = spreadsheet('admin',{'_알림_발송연결':[
  ['발송 종류','연결 점검'],['ONLINE_REGISTRATION','READY'],['COMPLETION_ARMY',JSON.stringify(liveScope)]
]});
assert.equal(context.contactAdminConnections_(connectionBook,org).completion.version,liveScope.version);
assert.equal(context.contactAdminConnections_(connectionBook,{...org,id:'org28'}).completion,undefined);
const worshipOnly = {...org,id:'worship',groups:[
  {...org.groups[0],teamServices:{'예시팀':5}}, ...org.groups.slice(1)
]};
assert.equal(context.contactAdminConnections_(connectionBook,worshipOnly,[org,worshipOnly]).completion?.version,
  liveScope.version, '팀별 예배만 바꾼 뒤에도 운영 연결 증명이 유효하다');
const changedTeams = {...org,id:'new-teams',groups:[
  {...org.groups[0],teams:['새팀']}, ...org.groups.slice(1)
]};
assert.equal(context.contactAdminConnections_(connectionBook,worshipOnly,[org,changedTeams,worshipOnly]).completion,
  undefined, '다른 편성을 적용했다가 돌아오면 이전 승인을 자동 적용하지 않는다');
const laterScope = context.completionMailScope_(worshipOnly);
assert.equal(context.contactAdminConnections_(connectionBook,worshipOnly,[org,worshipOnly],laterScope).completion?.version,
  laterScope.version, '같은 보고 범위의 최근에 승인한 판도 계속 사용할 수 있다');
connectionBook.getSheetByName('_알림_발송연결').getRange(3,2).setValue(JSON.stringify(laterScope));
assert.equal(context.contactAdminConnections_(connectionBook,worshipOnly,[org,worshipOnly],liveScope).completion?.version,
  liveScope.version, '발송기가 연결 확인을 다시 해도 기존 수신 승인을 쓴다');
const worshipBook = spreadsheet('admin',{'_군팀_적용이력':[
  ['판','적용 시각','회기','설정'],
  [org.id,new Date('2026-01-01T00:00:00Z'),org.term,JSON.stringify(org)],
  [changedTeams.id,new Date('2099-01-01T00:00:00Z'),changedTeams.term,JSON.stringify(changedTeams)],
  [worshipOnly.id,new Date('2026-01-02T00:00:00Z'),worshipOnly.term,JSON.stringify(worshipOnly)]
]});
const worshipHistory = context.contactAdminOrganization_(worshipBook);
assert.deepEqual(normalize(worshipHistory.history).map(item=>item.id),[org.id,worshipOnly.id]);
assert.equal(worshipHistory.active.id,worshipOnly.id);
const checkedVersion = context.readMailRouteBook_(book,true).version;
context.contactAdminContext_ = () => ({book,actor:'test@example.com',current:context.readMailRouteBook_(book,true),
  org,completion:liveScope,arm:true,contacts:prior.contacts});
const firstArmy = {contacts:prior.contacts,version:checkedVersion,orgVersion:org.id,
  completionVersion:liveScope.version,editors:[{key:'COMPLETION_ARMY',group:'stable',state:'적용',values:'army@example.com'}]};
const armyPreview = context.contactAdminPreview(firstArmy);
context.contactAdminApply(firstArmy,armyPreview.token);
const armyActive = context.readMailRouteBook_(book,true);
const beforeArmy = context.contactAdminReadArchive_({book,current:armyActive},armyActive.previousVersion);
assert.equal(beforeArmy.completionScope.version,liveScope.version);
assert.equal(beforeArmy.routes.COMPLETION_ARMY.stable.state,'기존 방식');
assert.equal(beforeArmy.previousVersion,checkedVersion);
context.contactAdminContext_ = () => ({book,actor:'test@example.com',current:previousSnapshot,
  org,completion:scope,arm:true,contacts:prior.contacts});
const previewYear = context.contactAdminPreview({...newYear,version:'p1',orgVersion:'org27',completionVersion:'scope27'});
assert.ok(previewYear.changes.some(change=>change.label==='종료 군 · 이전 군' && change.before[0]==='retired@example.com'));
assert.ok(previewYear.changes.some(change=>change.label.endsWith('새 표시') && change.before[0]==='새 회기 승인 대기'));
const conflictingOrg = {...org,groups:[org.groups[0], {...org.groups[1],id:'stable'}]};
const orgBook = spreadsheet('admin',{'_군팀_적용이력':[
  ['판','적용 시각','회기','설정'],
  ['org27',new Date('2026-01-01T00:00:00Z'),2027,JSON.stringify(conflictingOrg)]
]});
assert.throws(() => context.contactAdminOrganization_(orgBook), /중복/);
const savedDraft = JSON.stringify({term:2027,base:'p1',armySource:context.contactAdminArmySource_(prior),candidates:[
  {id:'stable',candidate:prior.routes.COMPLETION_ARMY.stable},
  {id:'ended',candidate:prior.routes.COMPLETION_ARMY.ended}
]});
const drafts = spreadsheet('admin',{'_알림_회기초안':[
  ['회기','원본 판','저장 시각','확인합','준비 초안'],
  [2027,'p1',new Date(),context.mailRouteDigest_(savedDraft),savedDraft]
]});
const preparation = {current:prior,book:drafts,org,completion:scope,arm:true};
assert.deepEqual(normalize(context.contactAdminPrepared_(preparation)).candidates.map(entry=>entry.id),['stable']);
assert.equal(context.contactAdminPrepared_({...preparation,current:{...prior,version:'p2'}}).valid,true);
assert.equal(context.contactAdminPrepared_({...preparation,current:{...prior,
  routes:{COMPLETION_ARMY:{stable:{state:'발송 중지',to:[]}}}}}).valid,false);
assert.equal(context.contactAdminPrepared_({...preparation,arm:false}).valid,false);
drafts.getSheetByName('_알림_회기초안').rows[1][4] += ' ';
assert.throws(() => context.contactAdminPrepared_(preparation),/확인합/);
const futureBook = spreadsheet('draft',{'군·팀 설정':[
  [],['회기',2028],[],[],[],[],[],
  ['가','같은 이름',null,null,true,null,null,null,null,null,''],
  ['나','이어가는 군',null,null,true,null,null,null,null,null,'stable']
]});
const namedLikeTemporaryId = {...org,groups:[{id:'new:0',key:'가',label:'같은 이름'},org.groups[0]]};
const future = normalize(context.contactAdminNextYear_({book:futureBook,org:namedLikeTemporaryId}));
assert.deepEqual(future.comparison.carried.map(entry=>entry.id),['stable']);
assert.deepEqual(future.comparison.added.map(entry=>entry.id),[null]);
console.log('연락처 관리 화면의 번호·주소, 미연결 경로, 회기 승계 검증 통과');
