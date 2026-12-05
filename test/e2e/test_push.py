#!/usr/bin/env python3
"""Web Push: the notify-on-complete pref registers the service worker, asks for
permission, subscribes, and unsubscribes when turned off. The service worker
and push manager are stubbed after page load (the toggle path runs on click);
push endpoints are fetch-mocked. The push API itself is live-verified."""

import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lib import Browser, WEBUI_URL

STUB = r"""(() => {
  window.__pushStub = { calls: [], permission: 'granted', subscribed: false };
  const subscription = {
    endpoint: 'https://fcm.googleapis.com/fcm/send/e2e-stub-subscription',
    keys: {
      p256dh: 'BEZkaTzNLvKS3B41Jpn5_7DYfsjpvR3PrOfr60VouvWJUB0ccE1EPUnwjOfQ5uCXnQKJxq_TDpLqxPq6VX_FUIs',
      auth: 'BLxul7ShfGixKkwRFgYn4w',
    },
    toJSON() { return { endpoint: this.endpoint, keys: this.keys }; },
  };
  const registration = {
    pushManager: {
      getSubscription: async () => window.__pushStub.subscribed ? subscription : null,
      subscribe: async () => { window.__pushStub.subscribed = true; return subscription; },
    },
  };
  Object.defineProperty(navigator, 'serviceWorker', {
    configurable: true,
    value: { register: async () => { window.__pushStub.registered = true; return registration; } },
  });
  window.Notification = {
    get permission() { return window.__pushStub.permission; },
    requestPermission: async () => window.__pushStub.permission,
  };
  const realFetch = window.fetch.bind(window);
  const reply = (body, status = 200) => new Response(JSON.stringify(body), {status, headers: {'Content-Type': 'application/json'}});
  window.fetch = async (url, opts) => {
    const u = String(url);
    const method = (opts && opts.method) || 'GET';
    if (u === '/api/push/subscribe' && method === 'POST') {
      window.__pushStub.calls.push({url: u, body: JSON.parse(opts.body || '{}')});
      return reply({ok: true}, 201);
    }
    if (u === '/api/push/unsubscribe' && method === 'POST') {
      window.__pushStub.calls.push({url: u, body: JSON.parse(opts.body || '{}')});
      return reply({ok: true});
    }
    return realFetch(url, opts);
  };
  return true;
})()"""


def push_calls(browser, url):
    return [c for c in browser.ev('window.__pushStub.calls') if c['url'] == url]


def main():
    browser = Browser()
    try:
        browser.login()
        browser.open_main()
        sw = browser.ev("fetch('/sw.js').then(r => r.status)")
        assert sw == 200, f'sw.js not served: {sw}'
        print('1. service worker script is served: PASS')

        browser.ev(STUB)
        assert browser.ev("!!window.__pushStub"), 'stub not installed'

        # Turn the pref on: permission + subscribe flow
        browser.ev("document.getElementById('open-prefs').click()")
        time.sleep(0.4)
        browser.ev("document.getElementById('pref-notify-complete').checked = true")
        browser.ev("document.getElementById('pref-save').click()")
        deadline = time.time() + 4
        while time.time() < deadline and not push_calls(browser, '/api/push/subscribe'):
            time.sleep(0.1)
        subs = push_calls(browser, '/api/push/subscribe')
        assert subs, 'no subscription was POSTed'
        assert subs[0]['body'].get('endpoint', '').startswith('https://fcm.googleapis.com/'), subs[0]['body']
        assert subs[0]['body'].get('keys', {}).get('auth'), 'subscription must carry keys'
        assert browser.ev("!!window.__pushStub.registered"), 'service worker was not registered'
        print('2. enabling the pref subscribes to web push: PASS')

        # 4) the test button verifies the whole chain in one tap
        browser.ev("""(() => {
            const real = window.fetch.bind(window);
            window.fetch = async (url, opts) => {
                if (String(url) === '/api/push/test' && (opts && opts.method) === 'POST') {
                    window.__pushStub.calls.push({url: u_of(url), body: {}});
                    return new Response(JSON.stringify({ok: true, results: [{host: 'fcm.googleapis.com', status: 201}]}), {status: 200, headers: {'Content-Type': 'application/json'}});
                }
                return real(url, opts);
            };
            function u_of(v) { return String(v); }
        })()""")
        browser.ev("document.getElementById('open-prefs').click()")
        time.sleep(0.4)
        browser.ev("document.getElementById('push-test').click()")
        deadline = time.time() + 4
        while time.time() < deadline and not push_calls(browser, '/api/push/test'):
            time.sleep(0.1)
        assert push_calls(browser, '/api/push/test'), 'test notification was not sent'
        print('4. send-test button hits the push test endpoint: PASS')

        # Turn it off: unsubscribe
        browser.ev("document.getElementById('open-prefs').click()")
        time.sleep(0.4)
        browser.ev("document.getElementById('pref-notify-complete').checked = false")
        browser.ev("document.getElementById('pref-save').click()")
        deadline = time.time() + 4
        while time.time() < deadline and not push_calls(browser, '/api/push/unsubscribe'):
            time.sleep(0.1)
        unsubs = push_calls(browser, '/api/push/unsubscribe')
        assert unsubs, 'no unsubscribe was POSTed'
        assert unsubs[0]['body'].get('endpoint', '').startswith('https://fcm.googleapis.com/'), unsubs[0]['body']
        print('3. disabling the pref unsubscribes: PASS')

        print('ALL PASS')
        return 0
    finally:
        browser.close()


if __name__ == '__main__':
    sys.exit(main())
