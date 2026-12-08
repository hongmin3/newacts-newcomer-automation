"""Validates: REQ-MAILROUTING-004."""
import hashlib
import json
import tempfile
import unittest
from contextlib import nullcontext
from datetime import date
from pathlib import Path
from unittest import mock
from types import SimpleNamespace

from desktop.service import SettlementService, ReportPreview
from mail_routing import read_mail_routes, reserve_delivery, complete_delivery
from settlement_email import build_report_previews, send_reports
from test_army_recipients import person


class MailRoutingTests(unittest.TestCase):
    def read_settings(self, corrupt=False, active_org='term-1', schema=1):
        settings = {
            'format': schema, 'orgVersion': 'term-1',
            'groups': [{'id': 'group-a', 'key': '신', 'label': '신군'}],
            'routes': {
                'SETTLEMENT_ADMIN': {'': {'state': '적용', 'to': ['manager@example.com']}},
                'SETTLEMENT_ARMY': {'group-a': {'state': '적용', 'to': ['army@example.com']}},
            },
        }
        if schema == 2:
            settings['contacts'] = {
                'educationAdmins': ['education@example.com'], 'registrationAdmins': ['registration@example.com'],
                'testRecipient': ['test@example.com'], 'executivePhones': [],
            }
        payload = json.dumps(settings, ensure_ascii=False)
        digest = hashlib.sha256(payload.encode()).hexdigest()
        service = mock.Mock()
        service.spreadsheets().values().get().execute.side_effect = [
            {'values': [['v1']]},
            {'values': [['v1', 'wrong' if corrupt else digest, payload]]},
            {'values': [[active_org, '2026-01-01T00:00:00Z']]},
        ]
        return read_mail_routes(service, 'settings')

    def test_group_and_overall_use_same_snapshot_in_both_entry_points(self):
        rows = [person('신')]
        run = date(2026, 12, 8)
        for schema in (1, 2):
            with self.subTest(schema=schema):
                routes = self.read_settings(schema=schema)
                previews = build_report_previews(rows, run, '', mail_routes=routes, mail_org_version='term-1')
                recipients = [list(p['recipients']) for p in previews]
                with mock.patch('settlement_email._send', return_value='test-id') as send:
                    send_reports(None, rows, run, '', mail_routes=routes, mail_org_version='term-1')
                self.assertEqual(recipients, [['manager@example.com'], ['army@example.com']])
                self.assertEqual([call.args[1] for call in send.call_args_list], recipients)
                self.assertTrue(all(preview['enabled'] for preview in previews))

    def test_tampered_configuration_and_org_change_block_mail(self):
        with self.assertRaisesRegex(ValueError, '적용본'):
            self.read_settings(corrupt=True)
        with mock.patch('settlement_email._send') as send:
            with self.assertRaisesRegex(ValueError, '군 편성'):
                send_reports(None, [person('신')], date(2026, 12, 8), '',
                             mail_routes=self.read_settings(active_org='term-2'), mail_org_version='term-1')
            send.assert_not_called()

    def test_shared_delivery_record_holds_uncertain_and_completed_attempts(self):
        with tempfile.TemporaryDirectory() as location:
            path = Path(location) / 'mail-delivery.sqlite3'
            self.assertTrue(reserve_delivery(path, '2026-12-08', 'overall', 'v1'))
            self.assertFalse(reserve_delivery(path, '2026-12-08', 'overall', 'v2'))
            complete_delivery(path, '2026-12-08', 'overall')
            self.assertFalse(reserve_delivery(path, '2026-12-08', 'overall', 'v2'))
            self.assertTrue(reserve_delivery(path, '2026-12-08', 'overall', 'v2', resend=True))

    def test_desktop_stops_if_settings_change_during_authentication(self):
        service = SettlementService.__new__(SettlementService)
        service.paths = SimpleNamespace(data_root=Path('.'))
        service.settings = SimpleNamespace(mail_routing_spreadsheet_id='settings')
        service.secret_store = None
        service.adapter = mock.Mock()
        service._load = mock.Mock(return_value={'deliveries': {}, 'as_of': '2026-12-08', 'test_mode': False})
        first = SimpleNamespace(version='v1', active_org_version='term-1')
        second = SimpleNamespace(version='v2', active_org_version='term-1')
        service._mail_routes = mock.Mock(side_effect=[first, second])
        service._reports = mock.Mock(return_value=[
            ReportPreview('overall', 'overall', ('test@example.com',), 'subject', '', '', True, None)
        ])
        service._previewed = {('run', 'overall')}
        service._previewed_mail_versions = {'run': 'v1'}
        with mock.patch('desktop.service.ProcessLock', return_value=nullcontext()):
            self.assertEqual(service.send_selected('run', ['overall']), {'overall': 'preview_required'})
        service.adapter.send.assert_not_called()


if __name__ == '__main__':
    unittest.main()
