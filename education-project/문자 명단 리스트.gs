/**
 * 교육 진행/미진행 문자 대상 명단 알림.
 * 메일 발송은 교육 출석 파일의 sendEducationEmail_ 안전 관문을 사용합니다.
 */
const NOTIFICATION_CONFIG = Object.freeze({
  registrationSpreadsheetId: '1jm0e72ydcHKK0vmDJcwu40ImX5DW5fQ634mCz508ZP8',
  registrationSheetName: '새가족교육 수료현황',
  fixedStartDate: '2025-11-02',
  weeksLimit: 15,
  executivePhones: [
    '010-7413-7693',
    '010-4155-4469',
    '010-3621-1131',
    '010-3190-5072'
  ]
});

function sendNewcomerNotificationsTrigger() {
  if (!EDUCATION_AUTOMATION.active) {
    console.log('교육 자동화가 비활성 상태라 문자 명단을 발송하지 않았습니다.');
    return;
  }
  return withEducationLock_(function () {
    return sendNewcomerNotifications_({});
  });
}
/**
 * 기존 함수명 호환. 트리거는 sendNewcomerNotificationsTrigger를 사용합니다.
 */
function sendNewcomerNotifications() {
  return sendNewcomerNotificationsTrigger();
}

/**
 * 사용자 승인 후 테스트 메일을 본인 한 명에게 발송합니다.
 */
function runNewcomerNotificationTest() {
  return withEducationLock_(function () {
    return sendNewcomerNotifications_({ forceTestRecipient: true });
  });
}

function sendNewcomerNotifications_(options) {
  const forceTestRecipient = Boolean(options && options.forceTestRecipient);
  const settings = educationMailSnapshot_(forceTestRecipient);
  const recipients = educationMailRecipients_('SMS_LIST', forceTestRecipient, settings);
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const limitDate = new Date(today);
  limitDate.setDate(limitDate.getDate() - NOTIFICATION_CONFIG.weeksLimit * 7);

  const fixedStart = new Date(NOTIFICATION_CONFIG.fixedStartDate);
  fixedStart.setHours(0, 0, 0, 0);
  const effectiveStart = limitDate < fixedStart ? fixedStart : limitDate;

  const listData = readNotificationListData_();
  const educationList = getEducationInProgressList_(effectiveStart, listData);
  const notStartedList = getNotStartedList_(effectiveStart, listData);
  const dateRange = formatNotificationDate_(effectiveStart) + ' ~ ' +
    formatNotificationDate_(today);

  const html = createNotificationHtml_(
    educationList,
    notStartedList,
    dateRange,
    listData.optOutPhones
  );

  sendNotificationCopies_({
    subject: '[뉴액츠 새가족부] 금주 새가족 교육 문자공지 명단 (' +
      formatNotificationDate_(today) + ')',
    body: 'HTML 형식의 문자공지 대상자 명단입니다.',
    htmlBody: html,
    recipients: recipients,
    delivery: settings && mailRoutingDelivery_(settings, 'SMS_LIST', '', formatNotificationDate_(today)),
    forceTestRecipient: forceTestRecipient
  }, formatNotificationDate_(today));

  const result = {
    educationInProgress: educationList.length,
    notStarted: notStartedList.length
  };
  console.log(JSON.stringify(result));
  return result;
}

function readNotificationListData_() {
  const attendanceRows = getEducationMasterSheet_().getDataRange().getValues().slice(1);
  const registrationSheet = SpreadsheetApp.openById(NOTIFICATION_CONFIG.registrationSpreadsheetId)
    .getSheetByName(NOTIFICATION_CONFIG.registrationSheetName);
  if (!registrationSheet) throw new Error('등록 수료현황 시트를 찾을 수 없습니다.');
  const completionRows = registrationSheet.getDataRange().getValues().slice(1);

  // 날짜와 교육 단계로 줄을 거르기 전에 두 원본의 거부 번호를 모두 모읍니다.
  const optOutPhones = new Set();
  for (const [rows, optOutColumn] of [[attendanceRows, 11], [completionRows, 12]]) {
    for (const row of rows) {
      if (String(row[optOutColumn] || '').trim().toUpperCase() !== 'O') continue;
      const key = notificationPhoneKey_(row[6]);
      if (key) optOutPhones.add(key);
    }
  }
  return { attendanceRows, completionRows, optOutPhones };
}

function getEducationInProgressList_(cutoffDate, data = readNotificationListData_()) {
  const result = [];

  for (const row of data.attendanceRows) {
    const name = String(row[4] || '').trim();
    const phone = formatEducationPhone_(row[6]);
    const weekDates = [row[7], row[8], row[9], row[10]];

    if (!name || !phone || data.optOutPhones.has(notificationPhoneKey_(row[6]))) continue;
    if (String(weekDates[3] || '').trim() !== '') continue;

    let lastDate = null;
    let completedWeeks = 0;
    weekDates.slice(0, 3).forEach(function (value) {
      const date = parseNotificationDate_(value);
      if (date) {
        lastDate = date;
        completedWeeks += 1;
      }
    });

    if (lastDate && lastDate < cutoffDate) continue;

    result.push({
      group: String(row[2] || '').trim(),
      team: String(row[3] || '').trim(),
      name: name,
      phone: phone,
      status: completedWeeks ? completedWeeks + '주차 완료' : '교육 시작 전',
      date: lastDate ? formatNotificationDate_(lastDate) : ''
    });
  }
  return dedupeNotificationPeople_(result);
}

function getNotStartedList_(cutoffDate, data = readNotificationListData_()) {
  const result = [];

  for (const row of data.completionRows) {
    const name = String(row[4] || '').trim();
    const phone = formatEducationPhone_(row[6]);
    const registrationDate = parseNotificationDate_(row[7]);
    const firstWeek = String(row[8] || '').trim();

    if (!name || !phone || firstWeek || data.optOutPhones.has(notificationPhoneKey_(row[6]))) continue;
    if (registrationDate && registrationDate < cutoffDate) continue;

    result.push({
      group: String(row[1] || '').trim(),
      team: String(row[2] || '').trim(),
      name: name,
      phone: phone,
      date: registrationDate
        ? formatNotificationDate_(registrationDate)
        : String(row[7] || '').trim()
    });
  }
  return dedupeNotificationPeople_(result);
}

// 등록 프로젝트의 carryOverPhoneKey_와 같은 규칙으로 비교합니다.
function notificationPhoneKey_(value) {
  let digits = normalizeEducationPhone_(value);
  if (/^82/.test(digits)) {
    const rest = digits.slice(2).replace(/^0/, '');
    if (rest.length >= 9 && rest.length <= 10) digits = '0' + rest;
  } else if (/^1[016-9]\d{7,8}$/.test(digits)) {
    digits = '0' + digits;
  }
  return digits;
}

function dedupeNotificationPeople_(list) {
  const seen = new Set();
  return list.filter(function (person) {
    const key = notificationPhoneKey_(person.phone);
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function createNotificationHtml_(educationList, notStartedList, dateRange, optOutPhones) {
  const executiveList = educationContacts_().executivePhones
    .filter(phone => !optOutPhones.has(notificationPhoneKey_(phone)))
    .map(phone => ({ phone: formatEducationPhone_(phone) }));

  const educationPhones = dedupeNotificationPeople_(
    educationList.concat(executiveList)
  );
  const notStartedPhones = dedupeNotificationPeople_(
    notStartedList.concat(executiveList)
  );

  let html = '';
  html += '<div style="font-family:Malgun Gothic,sans-serif;color:#333">';
  html += '<h2>[뉴액츠] 새가족 교육 문자공지 대상자</h2>';
  html += '<p><b>조회 기간:</b> ' + escapeEducationHtml_(dateRange) + '</p>';
  html += createNotificationTable_('교육 진행 중', educationList, true);
  html += createNotificationTable_('등록 후 교육 미진행', notStartedList, false);
  html += '<h3>문자 발송용 번호</h3>';
  html += '<p>20명 단위 구분선을 기준으로 나누어 복사하세요.</p>';
  html += '<h4>교육 진행 중</h4>' +
    createPhoneCopyBlock_(educationPhones);
  html += '<h4>교육 미진행</h4>' +
    createPhoneCopyBlock_(notStartedPhones);
  html += '</div>';
  return html;
}

function createNotificationTable_(title, list, showStatus) {
  let html = '<h3>' + escapeEducationHtml_(title) + ' (' + list.length + '명)</h3>';
  if (!list.length) return html + '<p>대상자 없음</p>';

  html += '<table border="1" cellpadding="6" cellspacing="0" ' +
    'style="border-collapse:collapse;text-align:center">';
  html += '<tr><th>군</th><th>팀</th><th>이름</th><th>전화번호</th>';
  if (showStatus) html += '<th>상태</th>';
  html += '<th>기준일</th></tr>';

  list.forEach(function (person) {
    html += '<tr>';
    html += '<td>' + escapeEducationHtml_(person.group) + '</td>';
    html += '<td>' + escapeEducationHtml_(person.team) + '</td>';
    html += '<td>' + escapeEducationHtml_(person.name) + '</td>';
    html += '<td>' + escapeEducationHtml_(person.phone) + '</td>';
    if (showStatus) {
      html += '<td>' + escapeEducationHtml_(person.status) + '</td>';
    }
    html += '<td>' + escapeEducationHtml_(person.date) + '</td>';
    html += '</tr>';
  });
  return html + '</table>';
}

function createPhoneCopyBlock_(list) {
  if (!list.length) return '<p>대상자 없음</p>';
  let html = '<div style="font-family:monospace;background:#f7f7f7;padding:12px">';
  list.forEach(function (person, index) {
    html += escapeEducationHtml_(person.phone) + '<br>';
    if ((index + 1) % 20 === 0 && index !== list.length - 1) {
      html += '<br><b style="color:#c00">----- 20명 구분선 -----</b><br><br>';
    }
  });
  return html + '</div>';
}

function parseNotificationDate_(value) {
  if (!value || String(value).trim() === '') return null;
  if (value instanceof Date && !isNaN(value.getTime())) return value;

  let text = String(value).trim().replace(/\./g, '/').replace(/\s/g, '');
  if (text.endsWith('/')) text = text.slice(0, -1);

  const shortMatch = text.match(/^(\d{1,2})\/(\d{1,2})$/);
  if (shortMatch) {
    return new Date(
      new Date().getFullYear(),
      Number(shortMatch[1]) - 1,
      Number(shortMatch[2])
    );
  }

  const date = new Date(text);
  if (isNaN(date.getTime())) return null;
  if (date.getFullYear() >= 1900 && date.getFullYear() < 2000) {
    date.setFullYear(date.getFullYear() + 100);
  }
  return date;
}

function formatNotificationDate_(date) {
  return Utilities.formatDate(new Date(date), 'Asia/Seoul', 'yyyy-MM-dd');
}

function sendNotificationCopies_(message, slot) {
  if (message.forceTestRecipient || EDUCATION_AUTOMATION.mode !== 'PRODUCTION') return sendEducationEmail_(message);
  const addresses = Array.from(new Set(message.recipients.map(v => String(v).trim().toLowerCase())));
  if (!addresses.length) return;
  if (addresses.some(v => !/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(v))) throw new Error('문자공지 수신 주소를 확인해 주세요.');
  const props = PropertiesService.getScriptProperties();
  const batch = message.delivery || mailRoutingDelivery_({version: 'legacy'}, 'SMS_LIST', '', slot);
  const previous = props.getProperty('MAIL_DELIVERY_' + batch.key);
  if (previous && previous.startsWith('SENT:')) return console.log(slot + ' 문자공지 일괄 발송 중복 생략');
  if (previous) throw new Error('이전 문자공지 일괄 발송 결과 확인 필요');
  let uncertain = 0;
  addresses.forEach((to, index) => {
    const label = slot + ' 문자공지 #' + (index + 1);
    try {
      const delivery = mailRoutingDelivery_(batch, 'SMS_LIST', to, slot);
      const prior = props.getProperty('MAIL_DELIVERY_' + delivery.key);
      if (prior && prior.startsWith('SENT:')) return console.log(label + ' 중복 생략');
      if (prior) throw new Error('확인 필요');
      sendEducationEmail_(Object.assign({}, message, {recipients: [to], delivery: delivery}));
      console.log(label + ' 요청 완료');
    } catch (_) {
      uncertain++;
      console.log(label + ' 확인 필요');
    }
  });
  if (uncertain) throw new Error('문자공지 발송 결과 확인 필요 ' + uncertain + '건');
}
