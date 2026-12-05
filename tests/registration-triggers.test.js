// 새 등록 스프레드시트의 묶음 프로젝트에 예약 실행 두 개를 만드는 함수를 확인한다.
// Validates: REQ-REG-005
const assert = require('node:assert/strict');
const { load } = require('./helpers/fake-sheets');

function setup(existing) {
  const app = load('registration-project/등록새가족-군현황 자동 배치.gs');
  const triggers = existing.slice();
  const created = [];
  const makeTrigger = spec => ({
    getHandlerFunction: () => spec.handler,
    getTriggerSource: () => spec.source || 'CLOCK',
    getUniqueId: () => spec.handler + '-' + (spec.day || 'x')
  });
  let nextDay = null;
  let nextHour = null;
  app.context.ScriptApp = {
    WeekDay: { MONDAY: 'MONDAY', FRIDAY: 'FRIDAY' },
    TriggerSource: { CLOCK: 'CLOCK', SPREADSHEETS: 'SPREADSHEETS' },
    getProjectTriggers: () => triggers.map(makeTrigger),
    deleteTrigger: trigger => {
      const index = triggers.findIndex(item => item.handler === trigger.getHandlerFunction() && (item.source || 'CLOCK') === trigger.getTriggerSource());
      assert.ok(index >= 0, '없는 트리거를 지우려 했다');
      triggers.splice(index, 1);
    },
    newTrigger: handler => {
      const builder = {
        timeBased: () => builder,
        onWeekDay: day => { nextDay = day; return builder; },
        atHour: hour => { nextHour = hour; return builder; },
        inTimezone: zone => { builder.zone = zone; return builder; },
        create: () => {
          created.push({ handler: handler, day: nextDay, hour: nextHour, zone: builder.zone });
          triggers.push({ handler: handler, source: 'CLOCK', day: nextDay });
        }
      };
      return builder;
    }
  };
  return { app, triggers, created };
}

// 1. 빈 프로젝트: 월요일 08시 정기 실행과 금요일 11시 수료 보고 두 개가 생긴다.
{
  const { app, triggers, created } = setup([]);
  const result = app.context.installRegistrationTriggers();
  assert.deepEqual(Array.from(result.removed), []);
  assert.deepEqual(Array.from(result.created), ['runRegistrationMaintenanceTrigger', 'runRegistrationReportingTrigger']);
  assert.deepEqual(JSON.parse(JSON.stringify(created)), [
    { handler: 'runRegistrationMaintenanceTrigger', day: 'MONDAY', hour: 8, zone: 'Asia/Seoul' },
    { handler: 'runRegistrationReportingTrigger', day: 'FRIDAY', hour: 11, zone: 'Asia/Seoul' }
  ]);
  assert.equal(triggers.length, 2);
}

// 2. 여러 번 실행해도 두 개만 남는다. 같은 작업의 옛 별칭 시계 트리거까지 지우고, 시트 편집 같은 다른 종류 트리거는 그대로 둔다.
{
  const { app, triggers } = setup([
    { handler: 'runRegistrationMaintenanceTrigger', source: 'CLOCK' },
    { handler: 'runAllAutomationTrigger', source: 'CLOCK' },
    { handler: 'runRegistrationReportingTrigger', source: 'CLOCK' },
    { handler: 'runRegistrationReportingTrigger', source: 'CLOCK' },
    { handler: 'runSystem', source: 'CLOCK' },
    { handler: 'onEditHandler', source: 'SPREADSHEETS' }
  ]);
  const first = app.context.installRegistrationTriggers();
  assert.deepEqual(Array.from(first.removed).sort(), ['runAllAutomationTrigger', 'runRegistrationMaintenanceTrigger', 'runRegistrationReportingTrigger', 'runRegistrationReportingTrigger', 'runSystem']);
  app.context.installRegistrationTriggers();
  const names = triggers.map(item => item.handler).sort();
  assert.deepEqual(names, ['onEditHandler', 'runRegistrationMaintenanceTrigger', 'runRegistrationReportingTrigger']);
}

console.log('등록 예약 실행 설치 검증 통과');
