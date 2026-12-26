#!/usr/bin/env python3
"""Exercise two actual rounds against the isolated loopback rehearsal instance."""
import copy
import datetime as dt
import http.client
import http.cookies
import json
import os
from pathlib import Path
import re
import subprocess
import urllib.parse
import uuid


def require(condition, description):
    if not condition:
        raise RuntimeError(description)


def sql(command):
    p = subprocess.run(['docker', 'exec', '-i', 'studyroom-local-postgres-1', 'psql',
                        '-U', 'studyroom_bootstrap', '-d', 'studyroom_qixue_01', '-XAtqv', 'ON_ERROR_STOP=1'],
                       input=command, text=True, capture_output=True)
    require(p.returncode == 0, 'Test database query failed')
    return p.stdout.strip()


class Browser:
    def __init__(self):
        self.cookies = {}

    def call(self, path, data=None, expected=200, key=None):
        headers = {'Cookie': '; '.join(f'{k}={v}' for k, v in self.cookies.items())}
        if data is not None:
            token = self.call('/auth/csrf')['csrfToken']
            headers.update({'X-CSRF-TOKEN': token, 'Content-Type': 'application/json',
                            'Idempotency-Key': str(key or uuid.uuid4()),
                            'Cookie': '; '.join(f'{k}={v}' for k, v in self.cookies.items())})
        c = http.client.HTTPConnection('localhost', 19388, timeout=15)
        c.request('GET' if data is None else 'POST', '/api/v1' + path,
                  None if data is None else json.dumps(data), headers)
        r = c.getresponse()
        for header, value in r.getheaders():
            if header.lower() == 'set-cookie':
                for name, item in http.cookies.SimpleCookie(value.split(";",1)[0]).items():
                    self.cookies[name] = item.value
        body = json.loads(r.read())
        if r.status != expected: print("Response code",body.get("error",{}).get("code"),"cookie names",list(self.cookies))
        c.close()
        require(r.status == expected, f'{path.split("?")[0]} expected {expected}, got {r.status}')
        return body.get('data')


def run():
    browser = Browser()
    info = browser.call('/auth/course')
    require(info['enabled'] and not info['authorized'] and not info['people'], 'Roster leak')
    browser.call('/auth/login', {'username': 'untrusted', 'password': 'invalid'}, 403)
    code = browser.call('/auth/device', {})['code']
    require(re.fullmatch('[A-F0-9]{10}', code), 'Invalid enrollment')
    approved = sql(f"""UPDATE core.course_device SET approved_at=now(), expires_at=now()+interval '10 min'
                   WHERE request_code='{code}' AND approved_at IS NULL RETURNING 1""")
    require(approved == '1', 'Test device not approved')
    try:
        info = browser.call('/auth/course')
        login = next(p['username'] for p in info['people'] if p['code'] == 'STUDENT')
        browser.call('/auth/login', {'username': login, 'password': 'invalid'}, 401)
        browser.call('/auth/login', {'username': login,
                                     'password': Path(os.environ['COURSE_TEST_PASSWORD_FILE']).read_text().strip()})
        previous = None
        first = None
        for iteration in range(2):
            old = copy.deepcopy(browser)
            new = browser.call('/auth/round', {'roundId': info['roundId']})
            old.call('/auth/me', expected=401)
            browser.call('/auth/round', {'roundId': info['roundId']}, 409)
            info = browser.call('/auth/course')
            require(new['roundId'] == info['roundId'], 'Round not persisted')
            require(browser.call('/reservations')['total'] == 0, 'Old reservation visible')
            require(browser.call('/violations')['total'] == 0, 'Old violation visible')
            require(browser.call('/repairs')['total'] == 0, 'Old repairs visible')
            if previous:
                browser.call('/reservations/' + previous, expected=404)
            base = dt.datetime.fromisoformat(info['time'].replace('Z', '+00:00'))
            def at(minutes):
                return (base + dt.timedelta(minutes=minutes)).isoformat()
            slot = {'startAt': at(60), 'endAt': at(120)}
            query = urllib.parse.urlencode(dict(slot, size=100))
            browser.call('/availability/rooms?' + query, expected=403)
            seat = next(s for s in browser.call('/availability/seats?' + query)['items']
                        if s['roomName'].startswith('302') and s['code'] == 'A01')
            require(not first or first != seat['seatId'], 'Reused seat identity')
            first = seat['seatId']
            create = dict(slot, seatId=first)
            key = uuid.uuid4()
            booking = browser.call('/reservations', create, 201, key)
            previous = booking['id']
            require(browser.call('/reservations', create, 201, key)['id'] == previous, 'Duplicate request')
            if iteration:
                break
            for minute, state in [(45, 'RESERVED'), (70, 'RESERVED'), (75, 'NO_SHOW'), (76, 'NO_SHOW')]:
                move = {'roundId': info['roundId'], 'from': info['time'], 'to': at(minute)}
                browser.call('/auth/time', move)
                browser.call('/auth/time', move, 409)
                info = browser.call('/auth/course')
                record = browser.call('/reservations/' + previous)
                require(record['status'] == state, 'Incorrect deadline')
            require(browser.call('/violations')['total'] == 1, 'Expected exactly one violation')
            require(sql("SET ROLE studyroom_core; SELECT count(*) FROM core.notification WHERE event_type IN ('M1_PRE_START','M1_LATE','NO_SHOW')") == '3', 'Missing reminders')
        print('PASS two rounds, rejection, old session, deadline reminders, unique violation, replay and rebooking')
    finally:
        sql(f"UPDATE core.course_device SET revoked_at=now() WHERE request_code='{code}'")
    browser.call('/auth/me', expected=401)


if __name__ == '__main__':
    run()
