SHEET_URL = "https://docs.google.com/spreadsheets/d/1jm0e72ydcHKK0vmDJcwu40ImX5DW5fQ634mCz508ZP8/edit?gid=0"
SOURCE_SHEET_NAME = "등록 새가족"
RESULT_SHEET_NAME = "정착률 2027"

DIMODE_URL = "https://hansungv6.dimode.co.kr/WebYouth/Default.aspx"

# 자동 로그인을 원할 때만 입력하세요. 비워 두면 브라우저에서 직접 로그인합니다.
USER_ID = ""
USER_PW = ""

# Google Cloud에서 만든 Desktop OAuth 클라이언트 JSON 파일입니다.
GOOGLE_OAUTH_CLIENT_FILE = "credentials.json"
GOOGLE_OAUTH_TOKEN_FILE = "token.json"

HEADLESS = False
SEARCH_DELAY = 0.8
PAGE_DELAY = 0.3
LOGIN_WAIT_SECONDS = 300

# 메일 안전 설정. 테스트 실행은 아래 주소 한 곳으로만 갑니다.
TEST_RECIPIENT = "ksj747172@gmail.com"
MIN_QUERY_COMPLETION_RATE = 0.95

# 지난 회기 명단을 다시 계산할 때만 적는다. 연도 없는 등록일을 이 날짜보다 늦지 않은 해로 읽는다.
ROSTER_END_DATE = ""
