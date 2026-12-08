"""Read the approved mail snapshot without changing legacy configuration."""
import hashlib
import json
import re
import sqlite3
from contextlib import closing
from dataclasses import dataclass
from datetime import datetime, timezone


_TAB = "'_메일_적용본'"
_EMAIL = re.compile(r"[^\s,@;]+@[^\s,@;]+\.[^\s,@;]+")


@dataclass(frozen=True)
class MailRoutes:
    version: str
    org_version: str
    groups: list[dict]
    routes: dict
    active_org_version: str | None = None

    def configured_armies(self, expected_version):
        settings = self.routes['SETTLEMENT_ARMY']
        if all(entry['state'] == '기존 방식' for entry in settings.values()):
            return None
        if expected_version != self.org_version or self.active_org_version != self.org_version:
            raise ValueError('군 편성 판을 대조한 뒤 정착률 메일 설정을 적용해 주세요.')
        return {group['key']: group['id'] for group in self.groups}

    def recipients(self, route, scope, existing):
        target = self.routes.get(route, {}).get(scope)
        if not target:
            raise ValueError('메일 적용본의 발송 상태를 확인해 주세요.')
        if target['state'] == '기존 방식':
            return list(existing)
        if target['state'] in ('발송 중지', '수신자 없음'):
            return []
        recipients = target['to']
        if target['state'] != '적용' or not recipients or len(recipients) > 50 or not all(
            isinstance(value, str) and _EMAIL.fullmatch(value) for value in recipients
        ):
            raise ValueError('메일 적용본의 수신자를 확인해 주세요.')
        return list(dict.fromkeys(recipients))


def read_mail_routes(sheets, spreadsheet_id):
    if not spreadsheet_id:
        return None
    try:
        values = sheets.spreadsheets().values()
        pointer = values.get(spreadsheetId=spreadsheet_id, range=f'{_TAB}!B1').execute()['values'][0][0]
        if not isinstance(pointer, str) or not pointer:
            raise ValueError('pointer')
        history = values.get(spreadsheetId=spreadsheet_id, range=f'{_TAB}!A3:C').execute().get('values', [])
        rows = [row for row in history if row and row[0] == pointer]
        if len(rows) != 1:
            raise ValueError('version')
        _, digest, source = rows[0]
        if hashlib.sha256(source.encode('utf-8')).hexdigest() != digest:
            raise ValueError('digest')
        settings = json.loads(source)
        if settings['format'] not in (1, 2) or not settings['orgVersion']:
            raise ValueError('format')
        groups = settings['groups']
        routes = settings['routes']
        if not isinstance(groups, list) or len({group['key'] for group in groups}) != len(groups):
            raise ValueError('groups')
        if set(routes['SETTLEMENT_ADMIN']) != {''} or set(routes['SETTLEMENT_ARMY']) != {group['id'] for group in groups}:
            raise ValueError('scope')
        active_org_version = None
        if any(entry['state'] != '기존 방식' for entry in routes['SETTLEMENT_ARMY'].values()):
            org_rows = values.get(spreadsheetId=spreadsheet_id, range="'_군팀_적용이력'!A2:B").execute().get('values', [])
            now = datetime.now(timezone.utc)
            for version, applied_at in org_rows:
                if datetime.fromisoformat(applied_at.replace('Z', '+00:00')) <= now:
                    active_org_version = version
            if not active_org_version:
                raise ValueError('active organization')
        result = MailRoutes(pointer, settings['orgVersion'], groups, routes, active_org_version)
        for kind in ('SETTLEMENT_ADMIN', 'SETTLEMENT_ARMY'):
            for scope in routes[kind]:
                result.recipients(kind, scope, [])
        return result
    except Exception:
        raise ValueError('정착률 메일 적용본을 읽거나 검증할 수 없습니다.') from None


def reserve_delivery(path, date_key, report_key, version, *, resend=False):
    path.parent.mkdir(parents=True, exist_ok=True)
    with closing(sqlite3.connect(path, timeout=10)) as db, db:
        db.execute(
            'CREATE TABLE IF NOT EXISTS deliveries (day TEXT, report TEXT, version TEXT, '
            'status TEXT, PRIMARY KEY (day, report))'
        )
        created = db.execute(
            "INSERT OR IGNORE INTO deliveries VALUES (?, ?, ?, 'sending')",
            (date_key, report_key, version),
        ).rowcount
        if created or not resend:
            return bool(created)
        return bool(db.execute(
            "UPDATE deliveries SET status='sending', version=? WHERE day=? AND report=? AND status='sent'",
            (version, date_key, report_key),
        ).rowcount)


def complete_delivery(path, date_key, report_key):
    with closing(sqlite3.connect(path, timeout=10)) as db, db:
        db.execute("UPDATE deliveries SET status='sent' WHERE day=? AND report=?", (date_key, report_key))


def delivery_status(path, date_key, report_key):
    with closing(sqlite3.connect(path, timeout=10)) as db:
        row = db.execute("SELECT status FROM deliveries WHERE day=? AND report=?", (date_key, report_key)).fetchone()
        return row[0] if row else None
