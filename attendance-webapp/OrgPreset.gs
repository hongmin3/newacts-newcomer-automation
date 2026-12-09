// 2027 회기 군·팀 편성(2026-12 승인 편성표). 설정 탭 초안을 한 번에 채우는 메뉴가 쓴다.
// 군별 담당자 메일은 이 파일에 두지 않는다. 운영 설정 탭에서만 입력한다.
const ORG_PRESET_2027 = {
  term: 2027,
  groups: [
    {key: '예', label: '예군', teams: ['가예', '하임', '아가', '예하']},
    {key: '남', label: '남군', teams: ['보배', '동행', '사이', '새빛']},
    {key: '신', label: '신군', teams: ['그날', '진리', '퓨어', '비유', '힐러']},
    {key: '운', label: '운군', teams: ['사도', '여기', '주인', '에덴', '예슈아']},
    {key: '비', label: '비군', teams: ['솔라', '주전', '샤인', '예비', '진토']},
    {key: '임', label: '임군', teams: ['나무', '두유', '열매', '예사']},
    {key: '지', label: '지군', teams: ['구름', '기회', '나라', '오예', '하나']},
    {key: '전', label: '전군', teams: ['모어', '여름', '이음', '하이', '보라']},
    {key: '슬', label: '슬군', teams: ['오소', '하루', '샘물', '주품']}
  ]
};

// 패션은 5부다. 운영 편성에 확정된 팀 이름으로 적는다.
const ORG_PRESET_2027_FIFTH_SERVICE = {
  신: ['비유', '힐러'],
  운: ['에덴', '예슈아'],
  비: ['샤인', '예비', '진토'],
  임: ['나무', '두유', '열매', '예사'],
  지: ['오예', '하나'],
  전: ['모어', '보라'],
  슬: ['샘물', '주품']
};

// 현재 초안의 군 표 행 중 사용을 켠 군에서, 약칭과 이름이 모두 같은 군의 담당자 메일과 군 식별 코드를 이어받는다.
// 같은 약칭의 행이 둘이면 어느 쪽을 이어받을지 알 수 없으므로 쓰기 전에 알린다.
// 식별 코드를 이어받지 못한 군은 코드를 비워 두고, 적용 때 적용 이력으로 정한다.
function orgPresetDraft_(preset, rows) {
  const prior = new Map();
  rows.forEach(function (row) {
    const key = orgText_(row[0]);
    if (!key) return;
    if (prior.has(key)) throw new Error('초안에 같은 군 약칭(' + key + ')의 행이 둘 있습니다. 하나만 남기고 다시 실행해 주세요.');
    prior.set(key, {
      label: orgText_(row[1]), enabled: row[4] === true,
      recipient: orgText_(row[3]), id: orgText_(row[ORG_GROUP_ID_COLUMN - 1])
    });
  });
  return {
    term: preset.term,
    groups: preset.groups.map(function (group) {
      const same = prior.get(group.key);
      const kept = same && same.enabled && same.label === group.label ? same : {recipient: '', id: ''};
      const fifth = ORG_PRESET_2027_FIFTH_SERVICE[group.key] || [];
      const teamServices = Object.fromEntries(group.teams.map(function (team) {
        return [team, fifth.includes(team) ? 5 : 4];
      }));
      return {
        key: group.key, label: group.label, recipient: kept.recipient, id: kept.id,
        teams: group.teams.slice(), teamServices: teamServices
      };
    })
  };
}

function snapshotOrgDraft_(sheet) {
  const last = sheet.getLastRow();
  const columns = Math.min(sheet.getMaxColumns(), ORG_TEAM_SERVICE_COLUMN);
  return {
    values: last < ORG_DRAFT_START ? []
      : sheet.getRange(ORG_DRAFT_START, 1, last - ORG_DRAFT_START + 1, columns).getValues(),
    term: sheet.getRange('B2').getValue(),
    status: sheet.getRange('B3').getValue()
  };
}

function restoreOrgDraft_(sheet, snapshot) {
  const usable = sheet.getMaxRows() - ORG_DRAFT_START + 1;
  const columns = Math.min(sheet.getMaxColumns(), ORG_TEAM_SERVICE_COLUMN);
  sheet.getRange(ORG_DRAFT_START, 1, usable, columns).clearContent();
  if (snapshot.values.length) {
    sheet.getRange(ORG_DRAFT_START, 1, snapshot.values.length, snapshot.values[0].length).setValues(snapshot.values);
  }
  sheet.getRange('B2').setValue(snapshot.term);
  sheet.getRange('B3').setValue(snapshot.status);
  SpreadsheetApp.flush();
}

function fillOrgSettingsWith2027() {
  // 권한은 확인 창보다 먼저 확인한다. 확인 창은 잠금 밖에서 띄운다(잠금을 쥔 채 기다리면 출석 제출이 막힌다).
  const context = orgAdminContext_();
  const ui = SpreadsheetApp.getUi();
  const teamCount = ORG_PRESET_2027.groups.reduce(function (sum, group) { return sum + group.teams.length; }, 0);
  const answer = ui.alert(
    '2027 편성으로 초안 채우기',
    '설정 탭의 군 표와 팀 표를 2027 편성(군 ' + ORG_PRESET_2027.groups.length + '개·팀 ' + teamCount +
      '개)으로 바꿉니다.\n사용을 켜 둔 군 중 약칭과 이름이 모두 같은 군의 담당자 메일은 유지되고, 2027에 없는 군의 행은 사라집니다.' +
      '\n적용은 하지 않으며 미리보기 및 적용에서 확인합니다. 계속할까요?',
    ui.ButtonSet.YES_NO
  );
  if (answer !== ui.Button.YES) return '';
  const message = withOrgPublishLock_(function () {
    ensureOrgDraftMayChange_(context);
    const sheet = requireOrgAdminTab_(context);
    const versions = readOrgVersions_();
    if (versions.some(function (version) { return Number(version.term) >= ORG_PRESET_2027.term; })) {
      throw new Error('2027 회기 이후 설정을 적용한 이력이 있어 초안을 바꾸지 않습니다. 다음 회기는 다음 회기로 복사를 사용해 주세요.');
    }
    const snapshot = snapshotOrgDraft_(sheet);
    const config = orgPresetDraft_(ORG_PRESET_2027, snapshot.values);
    // 시트를 바꾸기 전에 적용 때와 같은 규칙으로 검증한다.
    reconcileOrgGroupIds_(parseOrgDraft_(config.term, orgDraftRows_(config, true).values), versions);
    try {
      writeOrgDraft_(sheet, config, true);
      sheet.getRange('B3').setValue('2027 편성 초안');
      SpreadsheetApp.flush();
      const draft = readOrgDraft_(context);
      const filledTeams = draft.groups.reduce(function (sum, group) { return sum + group.teams.length; }, 0);
      return '2027 편성 초안을 채웠습니다. 군 ' + draft.groups.length + '개·팀 ' + filledTeams +
        '개입니다.\n담당자 메일을 확인한 뒤 군·팀 관리 → 미리보기 및 적용을 선택해 주세요.';
    } catch (error) {
      try {
        restoreOrgDraft_(sheet, snapshot);
      } catch (restoreError) {
        throw new Error('초안을 채우다 실패했고 원래 초안을 되돌리지도 못했습니다. 첫 적용이면 docs/org-2027.md의 표로 다시 채우고, 적용한 이력이 있으면 이전 적용을 초안으로 복원을 사용해 주세요. (' +
          error.message + ')');
      }
      throw new Error('초안을 채우다 실패해 원래 초안으로 되돌렸습니다. (' + error.message + ')');
    }
  });
  ui.alert(message);
  return message;
}
