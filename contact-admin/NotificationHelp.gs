const NOTIFICATION_HELP_TAB = '알림 관리 사용법';
const NOTIFICATION_CONTACT_HELP = {
  educationAdmins:'‘설문지 응답 시트1’의 출석을 ‘뉴액츠 새가족부 교육관리 → 교육 출석 현황’에 반영한 결과와 주말 문자공지 명단을 받습니다. 두 메일이 ‘기존 방식’일 때 이 목록을 씁니다.',
  registrationAdmins:'해당 회기 ‘뉴액츠 청년부 등록 새가족 현황 → 새가족교육 수료현황’의 전체 수료 보고를 받습니다. 전체 수료 보고가 ‘기존 방식’일 때 이 목록을 씁니다. 군별 보고는 군별 수신자를 따로 씁니다.',
  testRecipient:'등록·교육 시험 메일을 받을 주소 한 개입니다. 등록 유지관리 결과가 ‘기존 방식’일 때 군 배정 필요와 방문 결과도 이 주소로 보냅니다.',
  executivePhones:'교육 파일에서 문자공지 명단을 만들 때 임원 번호로 추가합니다. 주말 문자공지 메일에 포함되며 기존 문자 수신 거부가 적용됩니다.'
};
const NOTIFICATION_ROUTE_HELP = {
  EDUCATION_UPDATE:'교육 파일의 ‘교육 출석 현황’에 반영한 결과를 보냅니다.',
  SMS_LIST:'교육 파일의 문자공지 명단을 메일로 보냅니다. 문자 대상과 수신 거부는 기존 명단에서 확인합니다.',
  COMPLETION_ADMIN:'등록 파일의 ‘새가족교육 수료현황’을 합친 전체 보고입니다.',
  COMPLETION_ARMY:'등록 파일의 ‘새가족교육 수료현황’에서 이 군에 해당하는 통계를 보냅니다.',
  REG_MAINTENANCE:'등록 파일의 군 배정 필요와 방문 관리 결과가 한 통에 들어갑니다.',
  ONLINE_REGISTRATION:'온라인 등록 응답에서 청년부 연결 희망이며 조치가 없는 행을 기존 시간 예약에 맞춰 보냅니다.'
};
const NOTIFICATION_NOTE_HELP = '나중에 수신처를 확인할 때 참고하는 선택 메모입니다. 예를 들어 교육 담당이라고 적을 수 있습니다. 메모는 발송에 사용하지 않습니다.';

function notificationHelpRows_() {
  return [
    ['새가족 알림 관리 사용법','내용'],
    ['설정 열기','PC에서 시트를 새로고침하고 새가족 알림 관리 → 수신자·문자번호 관리를 엽니다. 설정 파일 소유자가 사용할 수 있습니다.'],
    ['교육 공통 수신자',NOTIFICATION_CONTACT_HELP.educationAdmins],
    ['등록 공통 수신자',NOTIFICATION_CONTACT_HELP.registrationAdmins],
    ['시험 수신자',NOTIFICATION_CONTACT_HELP.testRecipient],
    ['문자공지 임원 번호',NOTIFICATION_CONTACT_HELP.executivePhones],
    ['관리용 메모(선택)',NOTIFICATION_NOTE_HELP],
    ['메일마다 수신자 지정','해당 메일을 펼치고 적용을 선택한 뒤, 주소를 한 줄에 하나씩 입력합니다. 그 메일은 입력한 목록을 사용합니다.'],
    ['기존 방식','메일에 지정된 공통 목록 또는 기존 발송기의 수신처를 씁니다.'],
    ['발송 중지·수신자 없음','발송 중지는 그 메일만 멈춥니다. 수신자 없음은 받는 사람이 필요 없는 군별 수료에 사용합니다.'],
    ['온라인 등록',NOTIFICATION_ROUTE_HELP.ONLINE_REGISTRATION],
    ['군별 수료',NOTIFICATION_ROUTE_HELP.COMPLETION_ARMY+' 전체 수료 보고는 별도의 설정을 사용합니다.'],
    ['전화번호 입력','임원 번호를 한 줄에 하나씩 적습니다. 전부 빼려면 확인란을 선택합니다.'],
    ['미리보기 및 적용','변경 미리보기에서 전후 상태, 주소·번호와 메모를 보고 확인한 설정 적용을 누릅니다. 이 화면에서는 메일을 발송하지 않습니다.'],
    ['매년 군 개편','유지 후보, 신설 군, 종료 군을 확인합니다. 실제 보고에 쓰는 군 식별 코드가 이어질 때만 예전 주소가 후보로 표시됩니다.'],
    ['다음 회기','편성 초안을 보관해도 현재 발송은 이어집니다. 기존 군별 설정을 쓰는 도중 실제 보고 범위가 바뀌면 새 군 목록을 확인하고 적용합니다.'],
    ['이전 설정 복원','보존한 판을 초안으로 불러온 뒤 미리보고 적용합니다. 지난 회기의 군별 주소는 현재 군에 자동 적용되지 않습니다.']
  ];
}

function openNotificationHelp() {
  const context = contactAdminContext_();
  const existing = context.book.getSheetByName(NOTIFICATION_HELP_TAB);
  const sheet = existing || context.book.insertSheet(NOTIFICATION_HELP_TAB);
  if (!existing) {
    const rows = notificationHelpRows_();
    sheet.getRange(1,1,rows.length,2).setValues(rows).setWrap(true).setVerticalAlignment('middle');
    sheet.getRange(1,1,1,2).setFontWeight('bold').setBackground('#e4f0fa');
    sheet.setColumnWidth(1,190);
    sheet.setColumnWidth(2,600);
    sheet.setFrozenRows(1);
  }
  context.book.setActiveSheet(sheet);
}
