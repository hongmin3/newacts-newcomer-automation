// 2026 하반기 방문·행사 집계 기준으로 소스를 바꾼다. 2026 날짜를 쓰는 기존 방문 테스트용이다.
// 2027 기본값(시작일 2027-01-01, 행사 집계 꺼짐)은 tests/visitor-2027.test.js가 확인한다.
function legacy2026(text) {
  return text
    .replace("visitorStartDate: '2027-01-01'", "visitorStartDate: '2026-10-04'")
    .replace(/enabled: false,\s*firstDate: '',\s*secondDate: ''/,
      "enabled: true, firstDate: '2026-10-31', secondDate: '2026-11-01'");
}
module.exports = { legacy2026 };
