import base64
import html
import json
import re
from collections import defaultdict
from datetime import date, timedelta
from email.message import EmailMessage
from pathlib import Path

from desktop.legacy_config import config
from desktop.metrics import ARMY_ORDER, army_metrics, _settlement_is_known
from mail_routing import reserve_delivery, complete_delivery, delivery_status


DEFAULT_TEST_RECIPIENT = "ksj747172@gmail.com"
DEFAULT_ADMIN_RECIPIENTS = [
    "ksj747172@gmail.com",
    "kimth6805@gmail.com",
    "rayo072@naver.com",
]
# 2026과 2027에 모두 있는 군(신·임·전·슬)만 기존 담당자에게 군별 정착률 메일을 보낸다(2026-12-05 결정).
# 2027에 없는 군은 메일을 보내지 않는다. 다른 담당자는 설정 파일의 ARMY_RECIPIENTS에 넣는다.
# 관리자에게 가는 전체 보고는 그대로다.
DEFAULT_ARMY_RECIPIENTS = {
    "신": "smk941129@gmail.com",
    "전": "jbr0196@naver.com",
    "임": "dkssud2521@naver.com",
    "슬": "l__seul@naver.com",
}


def is_last_tuesday(day):
    return day.weekday() == 1 and (day + timedelta(days=7)).month != day.month


def _rate(attended, possible):
    return attended / possible if possible else None


def _rate_text(rate):
    return '-' if rate is None else f'{rate:.1%}'


def _format_date(value):
    return value.isoformat() if hasattr(value, "isoformat") else str(value or "-")


def _summary(items):
    metrics = army_metrics(items)
    total = sum(item['member_count'] for item in metrics)
    possible = sum(item['possible'] for item in metrics)
    attended = sum(item['attended'] for item in metrics)
    settled = sum(item['settled_count'] for item in metrics)
    review = sum(item['settlement_review_count'] for item in metrics)
    return {
        'total': total, 'completed': sum(item['completed_count'] for item in metrics),
        'possible': possible, 'attended': attended, 'rate': _rate(attended, possible),
        'settlement_rate': settled / total if total else None,
        'settled_count': settled,
        'observing_count': sum(item['observing_count'] for item in metrics),
        'unsettled_count': sum(item['unsettled_count'] for item in metrics),
        'settlement_review_count': review, 'settlement_provisional': bool(review),
        'recent3_attended': sum(item['recent3_attended'] for item in metrics),
    }


def _settlement_text(summary):
    if not summary['total']:
        return '-'
    if summary['settlement_review_count'] == summary['total']:
        return '확인필요 (잠정)'
    value = f"{summary['settlement_rate']:.1%} ({summary['settled_count']}/{summary['total']}명)"
    return value + (' (잠정·확인필요)' if summary['settlement_provisional'] else '')


def _recent3_text(summary):
    if summary['settlement_provisional'] and summary['settlement_review_count'] == summary['total']:
        return '확인필요 (잠정)'
    value = str(summary['recent3_attended'])
    return value + (' (잠정·확인필요)' if summary['settlement_provisional'] else '')


def _cell(value):
    return (
        '<td style="padding:8px;border:1px solid #e5e7eb;text-align:center;'
        'vertical-align:middle">' + html.escape(str(value)) + "</td>"
    )


def _summary_cards(summary):
    cards = [
        ("명단 인원", f'{summary["total"]}명', "#f3f4f6"),
        ("조회 완료", f'{summary["completed"]}명', "#dbeafe"),
        ("대상 주일", f'{summary["possible"]}회', "#fef3c7"),
        ("출석 주일", f'{summary["attended"]}회', "#dcfce7"),
        ("출석률", _rate_text(summary["rate"]), "#ede9fe"),
        ("정착률", _settlement_text(summary), "#ede9fe"),
        ("최근 3개월 출석 횟수", _recent3_text(summary), "#dcfce7"),
        ("정착 / 관찰 중 / 미정착 / 확인필요",
         f"{summary['settled_count']} / {summary['observing_count']} / {summary['unsettled_count']} / {summary['settlement_review_count']}", "#f3f4f6"),
    ]
    cells = "".join(
        '<td style="padding:12px 8px;text-align:center;background:' + color +
        ';border-radius:8px"><div style="font-size:12px;color:#6b7280">' +
        html.escape(label) + '</div><div style="margin-top:4px;font-size:20px;'
        'font-weight:700">' + html.escape(value) + "</div></td>"
        for label, value, color in cards
    )
    return (
        '<table role="presentation" style="width:100%;border-collapse:separate;'
        'border-spacing:8px;margin:0 0 22px"><tr>' + cells + "</tr></table>"
    )


def _member_table(items):
    head = "".join(_cell(value) for value in [
        "이름", "팀", "등록일", "대상 주일", "출석 주일", "출석률", "최근 3개월 출석 횟수", "정착상태", "조회 상태"
    ])
    rows = []
    for item in items:
        attendance_rate = item.get('출석률', item.get('rate', item.get('정착률')))
        rate = '-' if attendance_rate is None else f'{attendance_rate:.1%}'
        known = _settlement_is_known(item)
        recent = item['recent3_attended'] if known else '확인필요'
        state = item['settlement_status'] if known else ('대상외' if item.get('settlement_status') == '대상외' else '확인필요')
        values = [
            item["이름"], item["팀"] or "-", _format_date(item["등록일"]),
            item["대상 일요일"], item["출석 일요일"] if item["출석 일요일"] is not None else "-",
            rate, recent, state, item["조회 상태"],
        ]
        rows.append("<tr>" + "".join(_cell(value) for value in values) + "</tr>")
    return (
        '<table style="width:100%;margin:0 auto;border-collapse:collapse;'
        'font-size:13px;text-align:center"><thead><tr style="background:#eef2ff;'
        'font-weight:700">' + head + "</tr></thead><tbody>" + "".join(rows) +
        "</tbody></table>"
    )


def _army_summary_table(grouped):
    headers = ["군", "명단", "조회 완료", "대상 주일", "출석 주일", "출석률", "정착률", "최근 3개월 출석 횟수", "정착", "관찰 중", "미정착", "확인필요"]
    head = "".join(_cell(value) for value in headers)
    rows = []
    # 결과에 있는 군을 모두 보여 줘야 군별 합계가 위 전체 숫자와 맞는다.
    known = [army for army in ARMY_ORDER if grouped.get(army)]
    others = sorted((army for army in grouped if army not in ARMY_ORDER and grouped[army]), key=str)
    for army in known + others:
        summary = _summary(grouped[army])
        label = '미배정' if not army else army + '군' if army in ARMY_ORDER else str(army)
        values = [label, summary["total"], summary["completed"],
                  summary["possible"], summary["attended"], _rate_text(summary["rate"]),
                  _settlement_text(summary), _recent3_text(summary), summary['settled_count'],
                  summary['observing_count'], summary['unsettled_count'], summary['settlement_review_count']]
        rows.append("<tr>" + "".join(_cell(value) for value in values) + "</tr>")
    return (
        '<h3 style="margin:24px 0 8px;text-align:center">군별 정착률 현황</h3>'
        '<table style="width:100%;margin:0 auto;border-collapse:collapse;'
        'font-size:13px;text-align:center"><thead><tr style="background:#eef2ff;'
        'font-weight:700">' + head + "</tr></thead><tbody>" + "".join(rows) +
        "</tbody></table>"
    )


def build_html(title, items, as_of, grouped=None, sheet_url="", include_members=True):
    summary = _summary(items)
    content = (
        '<div style="max-width:980px;margin:0 auto;font-family:Malgun Gothic,Arial,'
        'sans-serif;color:#1f2937;text-align:center">'
        f'<h2 style="margin:0 0 8px;text-align:center">{html.escape(title)}</h2>'
        f'<p style="margin:0 0 16px;color:#6b7280;text-align:center">기준일: {as_of.isoformat()}</p>'
        + _summary_cards(summary)
    )
    if grouped is not None:
        content += _army_summary_table(grouped)
    if include_members:
        content += '<h3 style="margin:24px 0 8px;text-align:center">개인별 정착 현황</h3>'
        content += _member_table(items)
    if sheet_url:
        content += ('<p style="margin:22px 0;text-align:center"><a href="' +
                    html.escape(sheet_url, quote=True) + '">정착률 시트에서 전체 내용 보기</a></p>')
    return content + "</div>"


def _plain_text(title, items, as_of, sheet_url):
    summary = _summary(items)
    return "\n".join([
        title,
        f"기준일: {as_of.isoformat()}",
        f'명단 인원: {summary["total"]}명',
        f'조회 완료: {summary["completed"]}명',
        f'대상 주일: {summary["possible"]}회',
        f'출석 주일: {summary["attended"]}회',
        f'출석률: {_rate_text(summary["rate"])}',
        f'정착률: {_settlement_text(summary)}',
        f'최근 3개월 출석 횟수: {_recent3_text(summary)}',
        f"정착: {summary['settled_count']}명 / 관찰 중: {summary['observing_count']}명 / 미정착: {summary['unsettled_count']}명 / 확인필요: {summary['settlement_review_count']}명",
        "", sheet_url,
    ])


def _send(gmail_service, recipients, subject, text_body, html_body):
    message = EmailMessage()
    message["To"] = ", ".join(recipients)
    message["Subject"] = subject
    message.set_content(text_body)
    message.add_alternative(html_body, subtype="html")
    raw = base64.urlsafe_b64encode(message.as_bytes()).decode("ascii")
    response = gmail_service.users().messages().send(userId="me", body={"raw": raw}).execute()
    return response.get("id")


def settlement_recipient_plan(routes, mail_org_version, admins, army_recipients, *, include_armies=True):
    admin_to = list(admins)
    groups = None
    if routes:
        admin_to = routes.recipients('SETTLEMENT_ADMIN', '', admins)
        if include_armies:
            groups = routes.configured_armies(mail_org_version)
    if not include_armies:
        return admin_to, {}, False
    if groups is None:
        return admin_to, {army: [army_recipients[army]] for army in ARMY_ORDER if army_recipients.get(army)}, False
    return admin_to, {
        key: routes.recipients('SETTLEMENT_ARMY', group, [army_recipients[key]] if army_recipients.get(key) else [])
        for key, group in groups.items()
    }, True


def send_reports(gmail_service, results, as_of, sheet_url, test_mode=False, scope="all", *,
                 mail_routes=None, mail_org_version=None, delivery_path=None):
    test_recipient = getattr(config, "TEST_RECIPIENT", DEFAULT_TEST_RECIPIENT)
    admins = getattr(config, "ADMIN_RECIPIENTS", DEFAULT_ADMIN_RECIPIENTS)
    army_recipients = getattr(config, "ARMY_RECIPIENTS", DEFAULT_ARMY_RECIPIENTS)
    grouped = defaultdict(list)
    for item in results:
        grouped[item["군"]].append(item)

    admin_to, army_targets, custom_armies = settlement_recipient_plan(
        None if test_mode else mail_routes, mail_org_version, admins, army_recipients, include_armies=scope != "overall"
    )
    if test_mode:
        if not isinstance(test_recipient, str) or not re.fullmatch(r"[^\s,@;]+@[^\s,@;]+\.[^\s,@;]+", test_recipient):
            raise ValueError('정착률 테스트 메일의 수신자 한 명을 확인해 주세요.')
        admin_to = [test_recipient]

    sent = []
    day = as_of.isoformat()
    def deliver(key, recipients, subject, text, html_body):
        if not recipients:
            return
        track = mail_routes and delivery_path and not test_mode
        if track and not reserve_delivery(delivery_path, day, key, mail_routes.version):
            if delivery_status(delivery_path, day, key) == 'sent':
                return
            raise RuntimeError('이전 정착률 메일의 전달 결과를 발송함에서 확인해 주세요.')
        _send(gmail_service, recipients, subject, text, html_body)
        if track:
            complete_delivery(delivery_path, day, key)
        sent.append({"report": "전체" if key == 'overall' else key.removeprefix('army:'), "recipients": recipients})

    prefix = "[테스트]" if test_mode else ""
    title = "전체 새가족 정착률 현황"
    deliver(
        'overall', admin_to,
        f"{prefix}[새가족부] 전체 새가족 정착률 현황 - {as_of.isoformat()}",
        _plain_text(title, results, as_of, sheet_url),
        build_html(
            title, results, as_of, grouped=grouped, sheet_url=sheet_url,
            include_members=False,
        ),
    )

    if scope == "overall":
        return sent

    for army, targets in army_targets.items():
        items = grouped.get(army, [])
        if not items or not targets:
            continue
        recipients = [test_recipient] if test_mode else targets
        title = f"{army}군 새가족 정착률 현황"
        link = '' if custom_armies else sheet_url
        deliver(
            'army:' + army, recipients,
            f"{prefix}[새가족부] {army}군 새가족 정착률 현황 - {as_of.isoformat()}",
            _plain_text(title, items, as_of, link),
            build_html(title, items, as_of, sheet_url=link),
        )
    return sent


def ensure_safe_to_email(results):
    total = len(results)
    completed = sum(item["조회 상태"] == "조회완료" for item in results)
    minimum = float(getattr(config, "MIN_QUERY_COMPLETION_RATE", 0.95))
    actual = completed / total if total else 0
    if actual < minimum:
        raise RuntimeError(
            f"조회 완료율이 {actual:.1%}로 안전 기준 {minimum:.1%}보다 낮아 운영 시트 갱신과 메일 발송을 멈췄습니다."
        )
    return actual


def state_path(project_dir):
    return Path(project_dir) / "output" / "monthly_email_state.json"


def already_sent(project_dir, as_of):
    path = state_path(project_dir)
    if not path.exists():
        return False
    state = json.loads(path.read_text(encoding="utf-8"))
    return state.get("last_production_month") == as_of.strftime("%Y-%m")


def mark_sent(project_dir, as_of, sent):
    path = state_path(project_dir)
    path.parent.mkdir(exist_ok=True)
    path.write_text(json.dumps({
        "last_production_month": as_of.strftime("%Y-%m"),
        "sent_at": date.today().isoformat(),
        "reports": [item["report"] for item in sent],
    }, ensure_ascii=False, indent=2), encoding="utf-8")


def build_report_previews(results, as_of, sheet_url, *, test_mode=False, mail_routes=None, mail_org_version=None):
    from desktop.metrics import army_metrics
    metrics = army_metrics(results)
    complete = sum(item['completed_count'] for item in metrics)
    overall_ok = bool(results) and complete / len(results) >= .95
    grouped = defaultdict(list)
    for item in results:
        grouped[item['군']].append(item)
    admins, armies, custom_armies = settlement_recipient_plan(
        None if test_mode else mail_routes, mail_org_version, DEFAULT_ADMIN_RECIPIENTS, DEFAULT_ARMY_RECIPIENTS
    )
    definitions = [('overall','전체 새가족 정착률 현황',results,tuple(admins),overall_ok)]
    metrics_by_army = {item['army']:item for item in metrics}
    report_armies = tuple(armies) if custom_armies else ARMY_ORDER
    for army in report_armies:
        items = grouped.get(army)
        if items:
            completion_rate = metrics_by_army[army]['completion_rate'] if army in metrics_by_army else (
                sum(item.get('조회 상태') == '조회완료' for item in items) / len(items)
            )
            definitions.append(('army:'+army,army+'군 새가족 정착률 현황',items,
                                tuple(armies.get(army, [])),overall_ok and completion_rate>=.95))
    # Unassigned/unknown groups have visible exclusion reasons and no recipients.
    for army in ('미배정','군 정보 검토'):
        items = [p for p in results if (not p.get('군') if army=='미배정' else p.get('군') and p['군'] not in report_armies)]
        if items: definitions.append(('excluded:'+army,army,items,(),False))
    reports=[]
    for key,title,items,recipients,quality in definitions:
        recipients = (DEFAULT_TEST_RECIPIENT,) if test_mode and recipients else recipients
        enabled=quality and bool(recipients)
        link = '' if custom_armies and key.startswith('army:') else sheet_url
        reports.append(dict(key=key,title=title,recipients=recipients,
            subject=(' [테스트]' if test_mode else '')+'[새가족부] '+title+' - '+as_of.isoformat(),
            text=_plain_text(title,items,as_of,link),
            html=build_html(title,items,as_of,grouped=grouped if key=='overall' else None,
                            sheet_url=link,include_members=key!='overall'),
            enabled=enabled,reason=None if enabled else ('운영 발송 대상 군이 아닙니다.' if key.startswith('excluded:') else '이 군의 담당자 메일이 없어 보내지 않습니다.' if key.startswith('army:') and not recipients else '전체와 해당 군의 조회 완료율이 95% 이상이어야 합니다.')))
    return reports
