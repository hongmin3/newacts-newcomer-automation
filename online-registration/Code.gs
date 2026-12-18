/**
 * 기존 온라인 등록 안내의 시간 예약 진입점입니다.
 */
function sendWeeklyNewFamilyReport() {
  return withRunWatch_('ONLINE_REGISTRATION', runWeeklyNewFamilyReport_, sendOnlineRunWatchMail_);
}

/** 멈춤 알림(REQ-WATCH-001). 명단과 다른 발송 번호를 써서 같은 날 명단 발송을 막지 않는다. */
function sendOnlineRunWatchMail_(message, settings) {
  const slot = "RUN_WATCH " + Utilities.formatDate(new Date(), "Asia/Seoul", "yyyy-MM-dd") + " " + message.key;
  deliverOnlineRegistration_(settings, slot, {
    to: message.recipients.join(","), subject: message.subject, body: message.body
  });
}

function runWeeklyNewFamilyReport_() {
  // 겹친 실행이 같은 기준 시각을 읽고 두 번 보내지 않도록 전체를 문서 잠금으로 묶는다(REQ-MAILROUTING-012).
  const runLock = LockService.getDocumentLock();
  if (!runLock.tryLock(30000)) throw new Error("온라인 등록 명단 실행이 이미 진행 중입니다.");
  try {
    return sendWeeklyNewFamilyReportLocked_();
  } finally {
    runLock.releaseLock();
  }
}

function sendWeeklyNewFamilyReportLocked_() {
  const delivery = readOnlineRegistrationRouting_();
  if (!delivery.recipients.length) return;
  const slot = Utilities.formatDate(new Date(), "Asia/Seoul", "yyyy-MM-dd");
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheetUrl = ss.getUrl();
  const sheetName = "2025.1.1~";
  const sheet = ss.getSheetByName(sheetName);

  if (!sheet) {
    // 조용히 끝내면 명단이 멈춘 것을 아무도 모른다. 예외를 내 실패 알림이 가게 한다.
    throw new Error("온라인 등록 시트를 찾을 수 없습니다: " + sheetName);
  }

  // 데이터 가져오기 (속도 최적화를 위해 getValues() 사용)
  const data = sheet.getDataRange().getValues();
  const headers = data[0];
  const rows = data.slice(1);

  // 1. 기준 날짜 설정 (2026년 1월 1일)
  const startDate = new Date(2026, 0, 1); // 월은 0부터 시작하므로 0이 1월입니다.

  // 2. 노출된(숨겨지지 않은) 열 인덱스 찾기
  let visibleColumnIndices = [];
  for (let c = 0; c < headers.length; c++) {
    if (!sheet.isColumnHiddenByUser(c + 1)) {
      visibleColumnIndices.push(c);
    }
  }

  // 3. 조건에 맞는 행 필터링 및 소팅
  const filteredData = rows.filter((row) => {
    const timestamp = row[0]; // A열: 타임스탬프
    const isYouthTarget = row[1] && row[1].toString().includes("청년부 연결을 원합니다."); // B열
    const isActionEmpty = !row[2] || row[2].toString().trim() === ""; // C열: 조치 상황

    // 날짜 조건 확인 (2026년 1월 1일 이후인지)
    let isAfter2026 = false;
    if (timestamp instanceof Date) {
      isAfter2026 = timestamp >= startDate;
    } else if (timestamp) {
      const dateVal = new Date(timestamp);
      isAfter2026 = !isNaN(dateVal.getTime()) && dateVal >= startDate;
    }

    // 조건: 청년부 연결 희망 + 조치 미기재 + 2026년 이후 데이터
    return isYouthTarget && isActionEmpty && isAfter2026;
  });

  // 날짜순으로 정렬 (최신순: b - a, 과거순: a - b)
  filteredData.sort((a, b) => new Date(a[0]) - new Date(b[0]));

  // 새 대상이 있는 날만 보낸다(REQ-MAILROUTING-012). 기준 시각은 마지막 확인 때 본 연결 희망 행의 가장 늦은 시각이다.
  const props = PropertiesService.getScriptProperties();
  const seenRaw = props.getProperty(ONLINE_SEEN_UNTIL_PROPERTY);
  const seenNumber = seenRaw === null || String(seenRaw).trim() === "" ? NaN : Number(seenRaw);
  const seenUntil = Number.isFinite(seenNumber) ? seenNumber : null; // 비었거나 숫자가 아니면 첫 실행으로 본다.
  const latestYouth = rows.reduce((max, row) => {
    if (!(row[1] && row[1].toString().includes("청년부 연결을 원합니다."))) return max;
    const time = onlineRowTime_(row[0]);
    return time !== null && time > max ? time : max;
  }, -Infinity);
  // 기준 시각은 뒤로 가지 않는다.
  const saveSeen = () => {
    const next = Math.max(latestYouth, seenUntil === null ? -Infinity : seenUntil);
    if (next > -Infinity && next !== seenUntil) props.setProperty(ONLINE_SEEN_UNTIL_PROPERTY, String(next));
  };
  const isNewRow = (row) => {
    const time = onlineRowTime_(row[0]);
    return seenUntil === null || (time !== null && time > seenUntil);
  };
  const newCount = filteredData.filter(isNewRow).length;
  const hasNew = newCount > 0;

  if (filteredData.length === 0 || !hasNew) {
    saveSeen();
    console.log(filteredData.length ? "새로 들어온 대상이 없어 보내지 않았습니다." : "2026년 1월 1일 이후 전송할 대상이 없습니다.");
    return;
  }

  // 4. 메일 본문 생성 (HTML 표)
  let htmlBody = "<h3>온라인 등록 청년부 연결 희망자 (2026년 이후 / 조치 미기재)</h3>";
  htmlBody += `<p>새로 들어온 ${newCount}명 / 미처리 전체 ${filteredData.length}명</p>`;
  htmlBody += "<table border='1' style='border-collapse: collapse; text-align: left; font-family: sans-serif;'>";
  htmlBody += "<thead><tr style='background-color: #f2f2f2;'><th style='padding: 8px; border: 1px solid #ddd;'>구분</th>";

  visibleColumnIndices.forEach(idx => {
    htmlBody += `<th style='padding: 8px; border: 1px solid #ddd;'>${escapeOnlineHtml_(headers[idx])}</th>`;
  });
  htmlBody += "</tr></thead><tbody>";

  filteredData.forEach(row => {
    htmlBody += `<tr><td style='padding: 8px; border: 1px solid #ddd;'>${isNewRow(row) ? "<b>새 대상</b>" : ""}</td>`;
    visibleColumnIndices.forEach(idx => {
      let val = row[idx];
      if (val instanceof Date) val = Utilities.formatDate(val, "GMT+9", "yyyy-MM-dd HH:mm");
      htmlBody += `<td style='padding: 8px; border: 1px solid #ddd;'>${escapeOnlineHtml_(val)}</td>`;
    });
    htmlBody += "</tr>";
  });
  htmlBody += "</tbody></table>";
  htmlBody += `<br><p><strong><a href="${sheetUrl}">▶ 온라인 등록 시트 바로가기 (클릭)</a></strong></p>`;

  // 5. 이메일 발송

  const subject = `청년부 연결 희망 온라인 등록 명단 (${slot})`;

  const delivered = deliverOnlineRegistration_(delivery.routing, slot, {
    to: delivery.recipients.join(','),
    subject: subject,
    htmlBody: htmlBody
  });
  if (delivered === false) {
    // 오늘 이미 보냈다. 기준 시각을 옮기면 새 대상이 다음 메일에서도 빠지므로 그대로 둔다.
    console.log("오늘 이미 보내 다시 보내지 않았습니다. 새 대상은 다음 실행에서 보냅니다.");
    return;
  }

  saveSeen();
  console.log(`${filteredData.length}건의 명단을 발송했습니다.`);
}

const ONLINE_SEEN_UNTIL_PROPERTY = "ONLINE_REGISTRATION_SEEN_UNTIL";

// 응답은 외부인이 쓴 글이므로 메일 HTML에 글자로만 넣는다.
function escapeOnlineHtml_(value) {
  return String(value === null || value === undefined ? "" : value)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

function onlineRowTime_(value) {
  const time = value instanceof Date ? value.getTime() : (value ? new Date(value).getTime() : NaN);
  return Number.isFinite(time) ? time : null;
}
