// 2027 회기 군·팀 편성(2026-12 승인 편성표 이미지 기준).
// 군 담당자 메일은 이 파일에 두지 않는다. 운영 설정 탭에서만 입력한다.
// 판독이 불확실했던 값은 docs/org-2027.md의 확인 목록에 있다.
const groups = [
  { key: '예', label: '예군', teams: ['가예', '하임', '아가', '예하'] },
  { key: '남', label: '남군', teams: ['보배', '서사', '사이', '새빛', '동행'] },
  { key: '신', label: '신군', teams: ['힐러', '비유', '진리', '그날', '퓨어'] },
  { key: '은', label: '은군', teams: ['에덴', '예슈아', '주인', '여신', '여기'] },
  { key: '비', label: '비군', teams: ['진토', '샤인', '예비', '주전', '솔라'] },
  { key: '임', label: '임군', teams: ['열매', '푸릇', '나무', '두유'] },
  { key: '지', label: '지군', teams: ['하나', '오예', '구름', '나라', '기회'] },
  { key: '전', label: '전군', teams: ['보라', '로뎀', '여름', '이음', '하이'] },
  { key: '슬', label: '슬군', teams: ['샘물', '주품', '하루', '오소'] }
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
