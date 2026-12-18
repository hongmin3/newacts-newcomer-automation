"""Validates: REQ-RATE-001, REQ-RATE-002, REQ-RATEDESKTOP-002, REQ-RATEDESKTOP-008"""
import re
import unittest
from collections import defaultdict
from datetime import date

import settlement_automation as automation
from desktop.metrics import member_metrics
from settlement_email import _army_summary_table, _summary, _summary_cards, build_report_previews

AS_OF = date(2027, 3, 30)


def person(army, index, status='조회완료'):
    base = member_metrics(date(2027, 3, 7), {date(2027, 3, 14): True}, AS_OF)
    return {**base, '군': army, '팀': '가', '이름': f'{army}{index}', '등록일': date(2027, 3, 7), '조회 상태': status,
            '대상 일요일': base['possible'], '출석 일요일': base['attended'], '출석률': base['rate']}


class Roster2027(unittest.TestCase):
    def test_every_army_row_adds_up_to_total(self):
        counts = {'신': 10, '예': 8, '남': 6, '운': 7, '비': 5, '지': 4, '임': 9, '전': 6, '슬': 5, '조': 3, '새군': 2, '': 1}
        results = [person(army, i) for army, size in counts.items() for i in range(size)]
        grouped = defaultdict(list)
        for item in results:
            grouped[item['군']].append(item)
        rows = re.findall(r'<tr>(.*?)</tr>', _army_summary_table(grouped).split('<tbody>')[1])
        cells = [re.findall(r'<td[^>]*>(.*?)</td>', row) for row in rows]
        self.assertEqual(sum(int(row[1]) for row in cells), _summary(results)['total'])
        self.assertEqual([row[0] for row in cells][:6], ['신군', '예군', '남군', '운군', '비군', '지군'])
        self.assertIn('미배정', [row[0] for row in cells])
        keys = {item['key'] for item in build_report_previews(results, AS_OF, '')}
        self.assertTrue({'army:예', 'army:남', 'army:운', 'army:비', 'army:지'} <= keys)

    def test_unknown_rate_is_not_zero_and_denominator_is_visible(self):
        self.assertIn('>-<', _summary_cards(_summary([])))
        self.assertIn('100.0% (2/2명)', _summary_cards(_summary([person('예', 0), person('예', 1)])))

    def test_yearless_registration_uses_nearest_past_year(self):
        parse = automation.parse_registration_date
        self.assertEqual(parse('3.7', date(2027, 3, 30)), date(2027, 3, 7))
        self.assertEqual(parse('12.6', date(2026, 12, 29)), date(2026, 12, 6))
        self.assertEqual(parse('12.20', date(2027, 1, 26)), date(2026, 12, 20))
        self.assertEqual(parse('2025-12-20', date(2027, 1, 26)), date(2025, 12, 20))
        self.assertEqual(parse('2.29', date(2029, 1, 10)), date(2028, 2, 29))
        automation.config.ROSTER_END_DATE = '2026-11-30'
        try:
            self.assertEqual(parse('12.7', date(2026, 12, 18)), date(2025, 12, 7))
        finally:
            del automation.config.ROSTER_END_DATE
        with self.assertRaises(ValueError):
            parse('13.40', date(2027, 1, 26))


if __name__ == '__main__':
    unittest.main()
