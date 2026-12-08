// Keep this reader identical in the education, registration and attendance projects.
// 운영 연락처 탭(REQ-ORGSETTINGS-006): 관리자 메일, 테스트 수신자, 문자공지 임원 번호.
// 설정 파일 연결 속성이 없으면 각 프로젝트 설정 객체의 값을 그대로 쓴다.
const OPS_CONTACTS_TAB = '운영 연락처';
const OPS_CONTACTS_HEADER = ['항목', '값', '사용', '메모'];
const OPS_CONTACT_KINDS = [
  {key: 'educationAdmins', label: '교육 관리자 메일', type: 'email'},
  {key: 'registrationAdmins', label: '등록 관리자 메일', type: 'email'},
  {key: 'testRecipient', label: '테스트 수신자', type: 'email', single: true},
  {key: 'executivePhones', label: '문자 임원 번호', type: 'phone'}
];
// Apps Script는 실행마다 전역 값을 새로 만든다. 그래서 이 값은 실행 한 번 동안만 유지된다.
let opsContactsCache_;

function readOpsContactsSheet_() {
  if (opsContactsCache_) return opsContactsCache_.entries;
  const props = PropertiesService.getScriptProperties();
  const dedicatedId = props.getProperty('OPS_CONTACTS_SPREADSHEET_ID');
  const propertyName = dedicatedId == null ? 'ORG_SETTINGS_SPREADSHEET_ID' : 'OPS_CONTACTS_SPREADSHEET_ID';
  const property = dedicatedId == null ? props.getProperty(propertyName) : dedicatedId;
  if (property === null || property === undefined) {
    opsContactsCache_ = {entries: null};
    return null;
  }
  // 속성은 있는데 값이 비었으면 연결 실수로 보고 멈춘다. 코드 값으로 돌아가 옛 수신자에게 보내지 않는다.
  const id = String(property).trim();
  if (!id) {
    throw new Error('운영 연락처: ' + propertyName + ' 값이 비어 있습니다. 설정 파일 ID를 확인해 주세요.');
  }
  let book;
  try {
    book = SpreadsheetApp.openById(id);
  } catch (_) {
    throw new Error('운영 연락처: 설정 파일을 열 수 없습니다. 실행 계정의 읽기 권한과 연결 속성을 확인해 주세요.');
  }
  const sheet = book.getSheetByName(OPS_CONTACTS_TAB);
  if (!sheet) {
    throw new Error('운영 연락처 탭이 없습니다. 출석 응답 파일의 군·팀 관리 → 설정 탭 준비로 탭을 만들어 주세요.');
  }
  const last = sheet.getLastRow();
  const rows = last ? sheet.getRange(1, 1, last, OPS_CONTACTS_HEADER.length).getValues() : [];
  const header = (rows[0] || []).map(function (value) { return String(value).trim(); });
  if (header.join('|') !== OPS_CONTACTS_HEADER.join('|')) {
    throw new Error('운영 연락처 탭의 머리글(1행)을 ' + OPS_CONTACTS_HEADER.join(', ') + ' 순서로 맞춰 주세요.');
  }

  const entries = {};
  OPS_CONTACT_KINDS.forEach(function (kind) { entries[kind.key] = []; });
  for (let index = 1; index < rows.length; index++) {
    const rowNumber = index + 1;
    const label = String(rows[index][0]).trim();
    const value = String(rows[index][1]).trim();
    if (!label && !value) continue;
    const kind = OPS_CONTACT_KINDS.find(function (item) { return item.label === label; });
    if (!kind) throw new Error('운영 연락처 탭 ' + rowNumber + '행 A열의 항목 이름을 확인해 주세요.');
    if (!isOpsContactEnabled_(rows[index][2]) || !value) continue;
    const normalized = normalizeOpsContact_(kind, value);
    if (!normalized) {
      throw new Error('운영 연락처 탭 ' + rowNumber + '행 B열의 ' + kind.label + ' 형식을 확인해 주세요.');
    }
    if (!entries[kind.key].includes(normalized)) entries[kind.key].push(normalized);
  }
  OPS_CONTACT_KINDS.forEach(function (kind) {
    if (kind.single && entries[kind.key].length > 1) {
      throw new Error('운영 연락처 탭의 ' + kind.label + '는 한 명만 사용으로 둘 수 있습니다.');
    }
  });
  opsContactsCache_ = {entries: entries};
  return entries;
}

function isOpsContactEnabled_(value) {
  return value === true || String(value).trim().toUpperCase() === 'TRUE';
}

function normalizeOpsContact_(kind, value) {
  if (kind.type === 'email') {
    // 메일 서비스가 받아들이는 일반 주소 한 개만 허용한다(점 연속·앞뒤 점, 밑줄 도메인, 하이픈으로 시작·끝나는 도메인 거절).
    const pattern = /^[A-Za-z0-9!#$%&'*+\/=?^_`{|}~-]+(?:\.[A-Za-z0-9!#$%&'*+\/=?^_`{|}~-]+)*@(?:[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?\.)+(?:[A-Za-z]{2,}|xn--[A-Za-z0-9-]*[A-Za-z0-9])$/;
    // 길이 한도: 주소 전체 254자, @ 앞 64자, 도메인 각 부분 63자.
    const parts = value.split('@');
    const fits = value.length <= 254 && parts[0].length <= 64 &&
      String(parts[1] || '').split('.').every(function (label) { return label.length <= 63; });
    return pattern.test(value) && fits ? value.toLowerCase() : '';
  }
  if (!/^[\d\s-]+$/.test(value)) return '';
  const digits = value.replace(/\D/g, '');
  if (!/^01[016789]\d{7,8}$/.test(digits)) return '';
  return digits.length === 11
    ? digits.replace(/^(\d{3})(\d{4})(\d{4})$/, '$1-$2-$3')
    : digits.replace(/^(\d{3})(\d{3})(\d{4})$/, '$1-$2-$3');
}

function validateAppliedOpsContacts_(contacts) {
  if (!contacts || typeof contacts !== 'object') throw new Error('적용판의 운영 연락처를 확인해 주세요.');
  OPS_CONTACT_KINDS.forEach(function (kind) {
    const values = contacts[kind.key];
    if (!Array.isArray(values) || values.length > 50 || new Set(values).size !== values.length ||
        (kind.key === 'testRecipient' ? values.length !== 1 : kind.type === 'email' && !values.length) ||
        values.some(function (value) { return typeof value !== 'string' || normalizeOpsContact_(kind, value) !== value; })) {
      throw new Error('적용판의 ' + kind.label + '를 확인해 주세요.');
    }
  });
}

/**
 * 항목마다 설정 탭 값(사용 중인 값이 있을 때) 또는 넘겨받은 코드 값을 돌려준다.
 * 설정 파일·탭·형식에 문제가 있으면 예외를 낸다. 오류 문구에는 값을 넣지 않는다.
 */
function readOperationalContacts_(defaults) {
  const approved = typeof readRuntimeMailRoutes_ === 'function' ? readRuntimeMailRoutes_() : null;
  const entries = approved && approved.format === 2 ? approved.contacts : readOpsContactsSheet_();
  const contacts = {};
  OPS_CONTACT_KINDS.forEach(function (kind) {
    const fromSheet = entries && (approved && approved.format === 2 || entries[kind.key].length) ? entries[kind.key] : null;
    contacts[kind.key] = {
      label: kind.label,
      type: kind.type,
      source: fromSheet ? 'sheet' : 'code',
      values: (fromSheet || (defaults && defaults[kind.key]) || []).slice()
    };
  });
  return contacts;
}

/** 연락처 확인 창에 쓰는 요약. 값은 넣지 않고 출처와 개수만 적는다. */
function describeOperationalContacts_(contacts, keys) {
  return keys.map(function (key) {
    const item = contacts[key];
    return item.label + ': ' + (item.source === 'sheet' ? '설정 탭' : '코드 값') + ' ' +
      item.values.length + (item.type === 'phone' ? '개' : '명');
  }).join('\n');
}
