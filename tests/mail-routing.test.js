// Validates: REQ-MAILROUTING-001, REQ-MAILROUTING-002, REQ-MAILROUTING-003
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');
const { load, spreadsheet } = require('./helpers/fake-sheets');

const app = load('attendance-webapp/MailRouting.gs');
const { context } = app;
vm.runInContext(fs.readFileSync(path.join(__dirname, '../attendance-webapp/OpsContacts.gs'), 'utf8'), context);
context.Utilities = {
  DigestAlgorithm: { SHA_256: 'sha256' },
  Charset: { UTF_8: 'utf8' },
  computeDigest(algorithm, value) {
    return Array.from(crypto.createHash(algorithm).update(value).digest());
  }
};
const org = {
  id: 'term-1',
  groups: [{ id: 'group-a', key: '예', label: '예군' }, { id: 'group-b', key: '신', label: '신군' }]
};
const scopes = [
  ['SMS_LIST', '', '적용'],
  ['COMPLETION_ARMY', 'group-a', '적용'],
  ['COMPLETION_ARMY', 'group-b', '수신자 없음'],
  ['REG_MAINTENANCE', '', '기존 방식']
];
const rows = [
  ['SMS_LIST', '', 'sms@example.com', true],
  ['SMS_LIST', '', ' SMS@EXAMPLE.COM ', true],
  ['SMS_LIST', '', 'removed@example.com', false],
  ['COMPLETION_ARMY', 'group-a', 'army@example.com', true]
];
const approved = context.validateMailRoutes_(scopes, rows, org);
const values = entry => Array.from(entry);
const resolve = (route, group, legacy, settings = approved) =>
  values(context.resolveMailRecipients_(settings, route, group, legacy));

assert.deepEqual(resolve('SMS_LIST', '', ['old@example.com']), ['sms@example.com']);
assert.deepEqual(resolve('EDUCATION_UPDATE', '', ['old@example.com']), ['old@example.com']);
assert.deepEqual(resolve('COMPLETION_ARMY', 'group-a', []), ['army@example.com']);
assert.deepEqual(resolve('COMPLETION_ARMY', 'group-b', ['old@example.com']), []);
assert.throws(() => resolve('COMPLETION_ARMY', 'missing', ['old@example.com']), /군/);
assert.throws(() => resolve('COMPLETION_ARMY', '', ['old@example.com']), /군/);
assert.throws(() => context.checkMailRouteOrganization_(approved, { id: 'future' }), /군/);

for (const [state, targets] of [
  [[['ONLINE_REGISTRATION', '', '적용']], [['ONLINE_REGISTRATION', '', 'a@example.com', true]]],
  [[['SMS_LIST', 'group-a', '적용']], [['SMS_LIST', 'group-a', 'a@example.com', true]]],
  [[['COMPLETION_ARMY', '', '적용']], [['COMPLETION_ARMY', '', 'a@example.com', true]]],
  [[['SMS_LIST', '', '적용']], [['SMS_LIST', '', 'broken', true]]],
  [[['SMS_LIST', '', '적용']], []],
  [[['REG_MAINTENANCE', '', '적용']], [['REG_MAINTENANCE', '', 'a@example.com', true], ['REG_MAINTENANCE', '', 'b@example.com', true]]]
]) {
  assert.throws(() => context.validateMailRoutes_(state, targets, org));
}

const json = JSON.stringify(approved);
const hash = context.mailRouteDigest_(json);
context.SpreadsheetApp.openById = () => spreadsheet('old-settings');
app.properties.set('OPS_CONTACTS_SPREADSHEET_ID', 'settings');
assert.equal(context.readMailRoutes_(), null);
const book = spreadsheet('settings', {
  '_메일_적용본': [['현재 판', 'v1'], ['판', '검증합', '적용본'], ['v1', hash, json]]
});
context.SpreadsheetApp.openById = () => book;
assert.equal(context.readMailRoutes_().version, 'v1');
assert.equal(app.properties.get('MAIL_ROUTING_ACTIVE_SOURCE'), 'settings');
context.SpreadsheetApp.openById = () => spreadsheet('old-settings');
assert.throws(() => context.readMailRoutes_(), /적용본/);
context.SpreadsheetApp.openById = () => book;
app.properties.set('MAIL_ROUTING_SPREADSHEET_ID', 'settings');
assert.equal(context.readMailRoutes_().version, 'v1');
book.getSheetByName('_메일_적용본').rows[2][1] = 'wrong';
assert.throws(() => context.readMailRoutes_(), /적용본/);
book.getSheetByName('_메일_적용본').rows[2][1] = hash;
context.Utilities.getUuid = () => 'v2';
context.SpreadsheetApp.flush = () => {};
context.Session = {getActiveUser: () => ({getEmail: () => 'admin@example.com'})};
vm.runInContext(fs.readFileSync(path.join(__dirname, '../attendance-webapp/MailRoutingAdmin.gs'), 'utf8'), context);
book.fail = ({row, col, phase}) => {
  if (row === 1 && col === 2 && phase === 'before') throw Error('write interrupted');
};
assert.throws(() => context.writeMailRouteVersion_(book.getSheetByName('_메일_적용본'), approved), /interrupted/);
assert.equal(context.readMailRoutes_().version, 'v1');
book.fail = null;
context.Utilities.getUuid = () => 'v3';
assert.equal(context.writeMailRouteVersion_(book.getSheetByName('_메일_적용본'), approved), 'v3');
assert.equal(context.readMailRoutes_().version, 'v3');

const sent = context.mailRoutingDelivery_({version: 'v1'}, 'COMPLETION_ARMY', 'group-a', '2026-12-08');
const uncertain = context.mailRoutingDelivery_({version: 'v1'}, 'COMPLETION_ARMY', 'group-b', '2026-12-08');
let attempted = 0;
context.mailRoutingSendOnce_(sent, () => { attempted++; });
context.mailRoutingSendOnce_(sent, () => { attempted++; });
assert.throws(() => context.mailRoutingSendOnce_(uncertain, () => { attempted++; throw Error('transport'); }), /transport/);
assert.throws(() => context.mailRoutingSendOnce_(uncertain, () => { attempted++; }), /전달/);
assert.equal(attempted, 2);

const source = fs.readFileSync(path.join(__dirname, '../attendance-webapp/MailRouting.gs'), 'utf8');
for (const project of ['education-project', 'registration-project', 'contact-admin']) {
  const copy = fs.readFileSync(path.join(__dirname, '..', project, 'MailRouting.gs'), 'utf8');
  assert.equal(copy, source);
  new vm.Script(copy);
}
for (const [file, helper, sender, route] of [
  ['education-project/교육 출석 현황 업데이트.gs', 'educationMailRecipients_', 'sendEducationEmail_', 'SMS_LIST'],
  ['registration-project/등록새가족-군현황 자동 배치.gs', 'registrationMailRecipients_', 'sendRegistrationEmail_', 'REG_MAINTENANCE']
]) {
  const gateway = load(file);
  const contacts = { admins: ['old@example.com'], testRecipient: 'test@example.com' };
  if (route === 'SMS_LIST') gateway.context.educationContacts_ = () => contacts;
  else gateway.context.registrationContacts_ = () => contacts;
  gateway.context.readMailRoutes_ = () => approved;
  gateway.context.resolveMailRecipients_ = (_settings, key, group, old) =>
    key === 'REG_MAINTENANCE' ? ['maint@example.com'] : resolve(key, group, old);
  const effective = gateway.context[helper](route, false);
  gateway.context[sender]({ subject: 'fixture', recipients: effective, forceTestRecipient: false });
  assert.equal(gateway.sent[0].to, route === 'SMS_LIST' ? 'sms@example.com' : 'maint@example.com');
  gateway.context[sender]({ subject: 'fixture', recipients: effective, forceTestRecipient: true });
  assert.equal(gateway.sent[1].to, 'test@example.com');
  assert.match(gateway.sent[1].subject, /^\[TEST\]/);
  gateway.context[sender]({ subject: 'fixture', recipients: [], forceTestRecipient: false });
  assert.equal(gateway.sent.length, 2);
}

const completion = load('registration-project/등록 새가족 새가족교육 수료현황 자동화.gs');
const registrations = completion.context;
vm.runInContext(fs.readFileSync(path.join(__dirname, '../registration-project/CompletionMailScope.gs'), 'utf8'),registrations);
let active = org;
const current = Object.assign({},approved,{managedCompletion:true});
registrations.REGISTRATION_AUTOMATION = {mode:'PRODUCTION'};
registrations.registrationMailSnapshot_ = () => current;
registrations.registrationMailDate_ = () => '2027-01-01';
registrations.registrationMailRecipients_ = (_route,test) => test ? ['test@example.com'] : ['overall@example.com'];
registrations.readRegistrationOrg_ = () => active;
registrations.registrationGroups_ = config => config.groups;
registrations.mailRouteGroupId_ = group => group.id;
registrations.resolveMailRecipients_ = (settings,key,id,legacy) => resolve(key,id,legacy,settings);
assert.deepEqual(values(registrations.registrationReportingRecipients_({}).groups.get('예')),['army@example.com']);
active = Object.assign({},org,{id:'term-2'});
const held = registrations.registrationReportingRecipients_({});
assert.deepEqual(values(held.groups.get('예')),[]);
assert.deepEqual(values(held.admins),['overall@example.com']);
assert.equal(registrations.registrationReportingRecipients_({forceTestRecipient:true}).groups,null);
assert.equal(completion.sent.length,0);
// Validates: REQ-MAILROUTING-010.
registrations.REGISTRATION_AUTOMATION.visitorStartDate = '2027-01-01';
registrations.Utilities = context.Utilities;
registrations.mailRouteDigest_ = context.mailRouteDigest_;
registrations.mailRouteText_ = context.mailRouteText_;
const baseOrg = {...org, term: 2027,effectiveAt:'2026-11-01T00:00:00Z'};
const serviceOrg = {...baseOrg,id:'worship-change',effectiveAt:'2026-11-02T00:00:00Z',
  groups:[{...org.groups[0],teamServices:{'예시팀':5}},org.groups[1]]};
const changedOrg = {...baseOrg,id:'team-change',effectiveAt:'2026-11-02T00:00:00Z',
  groups:[{...org.groups[0],teams:['새팀']},org.groups[1]]};
current.completionScope = registrations.completionMailScope_(baseOrg);
registrations.readOrgVersions_ = () => [baseOrg,serviceOrg];
registrations.readRegistrationMailPreview_ = () => current;
active = serviceOrg;
const beforeSend = () => registrations.registrationReportingRecipients_({sendEmail:false});
assert.deepEqual(values(beforeSend().groups.get('예')),['army@example.com']);
assert.deepEqual(values(registrations.registrationReportingRecipients_({}).groups.get('예')),['army@example.com']);
registrations.readOrgVersions_ = () => [baseOrg,{...changedOrg,effectiveAt:'2099-01-01T00:00:00Z'},serviceOrg];
assert.deepEqual(values(beforeSend().groups.get('예')),['army@example.com']);
registrations.readOrgVersions_ = () => [serviceOrg];
assert.deepEqual(values(beforeSend().groups.get('예')),[]);
active = changedOrg;
registrations.readOrgVersions_ = () => [baseOrg,changedOrg];
assert.deepEqual(values(beforeSend().groups.get('예')),[]);
assert.equal(completion.sent.length,0);
console.log('메일 수신 설정의 범위·적용본·프로젝트 공통 코드 검증 통과');
