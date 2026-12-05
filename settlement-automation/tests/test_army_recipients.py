"""Validates: REQ-RATEDESKTOP-004. 2027에도 있는 군만 기존 담당자에게 군별 정착률 메일이 간다."""
import unittest
from datetime import date
from unittest import mock

import settlement_email


def person(army, i=0):
    return {'No.': i + 1, '군': army, '팀': '시험팀', '이름': '가상' + str(i), '성별': '', '핸드폰': '',
            '등록일': '2026-09-01', '기준일': '2026-10-04', '대상 일요일': 5, '출석 일요일': 3, '정착률': .6,
            '최근 4주': '', '조회 상태': '조회완료', '비고': '', '디모데 ID': str(i),
            'possible': 5, 'attended': 3, 'rate': .6, 'recent_possible': 4, 'recent_attended': 2,
            'recent_rate': .5, 'observation_status': '충분', 'formula_version': 'recent4-v1'}


class ArmyRecipientsTests(unittest.TestCase):
    def test_only_armies_that_continue_in_2027_keep_a_recipient(self):
        self.assertEqual(set(settlement_email.DEFAULT_ARMY_RECIPIENTS), {'신', '임', '전', '슬'})
        for address in settlement_email.DEFAULT_ARMY_RECIPIENTS.values():
            self.assertRegex(address, r'^[^\s@]+@[^\s@]+\.[^\s@]+$')

    def test_cli_report_skips_army_without_recipient_but_keeps_overall(self):
        sent = []
        results = [person('신'), person('조')]
        with mock.patch.object(settlement_email, '_send', lambda service, to, *rest: sent.append(list(to))), \
                mock.patch.object(settlement_email, '_plain_text', lambda *a, **k: ''), \
                mock.patch.object(settlement_email, 'build_html', lambda *a, **k: ''), \
                mock.patch.object(settlement_email.config, 'ADMIN_RECIPIENTS', ['admin@example.invalid']), \
                mock.patch.object(settlement_email.config, 'ARMY_RECIPIENTS', {'신': 'army@example.invalid'}):
            reports = settlement_email.send_reports(None, results, date(2026, 12, 29), '', test_mode=False)
        self.assertEqual(sent, [['admin@example.invalid'], ['army@example.invalid']])
        self.assertEqual([item['report'] for item in reports], ['전체', '신'])

    def test_cli_report_with_default_recipients_skips_armies_not_in_2027(self):
        sent = []
        with mock.patch.object(settlement_email, '_send', lambda service, to, *rest: sent.append(list(to))), \
                mock.patch.object(settlement_email, '_plain_text', lambda *a, **k: ''), \
                mock.patch.object(settlement_email, 'build_html', lambda *a, **k: ''), \
                mock.patch.object(settlement_email.config, 'ADMIN_RECIPIENTS', ['admin@example.invalid']), \
                mock.patch.object(settlement_email.config, 'ARMY_RECIPIENTS', settlement_email.DEFAULT_ARMY_RECIPIENTS):
            settlement_email.send_reports(None, [person('신'), person('조')], date(2026, 12, 29), '', test_mode=False)
        self.assertEqual(sent, [['admin@example.invalid'], [settlement_email.DEFAULT_ARMY_RECIPIENTS['신']]])

    def test_desktop_preview_disables_army_without_recipient(self):
        results = [person('신', i) for i in range(10)] + [person('조', i + 10) for i in range(10)]
        previews = {item['key']: item for item in settlement_email.build_report_previews(results, date(2026, 12, 29), '')}
        self.assertTrue(previews['army:신']['enabled'])
        self.assertEqual(previews['army:조']['recipients'], ())
        self.assertFalse(previews['army:조']['enabled'])
        self.assertIn('담당자 메일', previews['army:조']['reason'])


if __name__ == '__main__':
    unittest.main()
