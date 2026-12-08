/**
 * 기존 온라인 등록 안내의 시간 예약 진입점입니다.
 */
function sendWeeklyNewFamilyReport() {
  const delivery = readOnlineRegistrationRouting_();
  if (!delivery.recipients.length) return;
  const slot = Utilities.formatDate(new Date(), "Asia/Seoul", "yyyy-MM-dd");
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheetUrl = ss.getUrl();
  const sheetName = "2025.1.1~";
  const sheet = ss.getSheetByName(sheetName);

  if (!sheet) {
    Logger.log("시트를 찾을 수 없습니다: " + sheetName);
    return;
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

  if (filteredData.length === 0) {
    console.log("2026년 1월 1일 이후 전송할 대상이 없습니다.");
    return;
  }

  // 4. 메일 본문 생성 (HTML 표)
  let htmlBody = "<h3>온라인 등록 청년부 연결 희망자 (2026년 이후 / 조치 미기재)</h3>";
  htmlBody += "<table border='1' style='border-collapse: collapse; text-align: left; font-family: sans-serif;'>";
  htmlBody += "<thead><tr style='background-color: #f2f2f2;'>";

  visibleColumnIndices.forEach(idx => {
    htmlBody += `<th style='padding: 8px; border: 1px solid #ddd;'>${headers[idx]}</th>`;
  });
  htmlBody += "</tr></thead><tbody>";

  filteredData.forEach(row => {
    htmlBody += "<tr>";
    visibleColumnIndices.forEach(idx => {
      let val = row[idx];
      if (val instanceof Date) val = Utilities.formatDate(val, "GMT+9", "yyyy-MM-dd HH:mm");
      htmlBody += `<td style='padding: 8px; border: 1px solid #ddd;'>${val}</td>`;
    });
    htmlBody += "</tr>";
  });
  htmlBody += "</tbody></table>";
  htmlBody += `<br><p><strong><a href="${sheetUrl}">▶ 온라인 등록 시트 바로가기 (클릭)</a></strong></p>`;

  // 5. 이메일 발송

  const subject = `청년부 연결 희망 온라인 등록 명단 (${slot})`;

  deliverOnlineRegistration_(delivery.routing, slot, {
    to: delivery.recipients.join(','),
    subject: subject,
    htmlBody: htmlBody
  });

  console.log(`${filteredData.length}건의 명단을 발송했습니다.`);
}
