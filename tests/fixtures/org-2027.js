// 2027 회기 군·팀 편성. 운영 설정 파일에 2026-12-06 적용된 판과 같은 순서다(2026-12-09 확인).
// 군 담당자 메일은 이 파일에 두지 않는다. 운영 설정 탭에서만 입력한다.

const groups = [
  { key: '예', label: '예군', teams: ['가예', '하임', '아가', '예하'] },
  { key: '남', label: '남군', teams: ['보배', '동행', '사이', '새빛'] },
  { key: '신', label: '신군', teams: ['그날', '진리', '퓨어', '비유', '힐러'] },
  { key: '운', label: '운군', teams: ['사도', '여기', '주인', '에덴', '예슈아'] },
  { key: '비', label: '비군', teams: ['솔라', '주전', '샤인', '예비', '진토'] },
  { key: '임', label: '임군', teams: ['나무', '두유', '열매', '예사'] },
  { key: '지', label: '지군', teams: ['구름', '기회', '나라', '오예', '하나'] },
  { key: '전', label: '전군', teams: ['모어', '여름', '이음', '하이', '보라'] },
  { key: '슬', label: '슬군', teams: ['오소', '하루', '샘물', '주품'] }
];

// 운영에서 적용된 버전과 같은 모양(설정 이력 한 줄을 풀어 쓴 값).
function version(options = {}) {
  return {
    id: options.id || 'term-2027',
    term: 2027,
    effectiveAt: options.effectiveAt || new Date('2026-12-06T00:00:00+09:00'),
    groups: groups.map(group => ({
      key: group.key, label: group.label, recipient: options.recipient || '', teams: group.teams.slice()
    }))
  };
}

module.exports = { groups, version };
