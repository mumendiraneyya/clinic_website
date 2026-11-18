#!/usr/bin/env python3
"""chat.py <phone> <text> [--button id] — one turn through the silent staging agent; prints what the patient would get."""
import sys, json, time, mcp
ids = json.load(open(__import__('os').path.join(__import__('os').path.dirname(__import__('os').path.abspath(__file__)), 'ids.json')))
def turn(phone, text, button='', wf=None):
    wf = wf or ids['conversation_staging']
    body = {"phone": phone, "text": ('[button:%s] ' % button if button else '') + text, "msg_id": "stg.%s.%d" % (phone, int(time.time() * 1000)), "name": "تجربة", "quoted_id": "", "forwarded": ""}
    g, dt = mcp.run_webhook(wf, 'When Executed by Parent', body, include=['Compose', 'Clinic AI Assistant'])
    ex = g.get('execution') or {}
    out = {'exec': g.get('executionId'), 'status': ex.get('status'), 'dt': round(dt, 1), 'reply': None, 'buttons': None, 'tools': None, 'intent': None, 'error': None}
    try:
        rd = (g.get('data') or {}).get('resultData', {})
        if rd.get('error'): out['error'] = str(rd['error'].get('message'))[:300]
        c = rd['runData']['Compose'][0]['data']['main'][0][0]['json']
        p = c['payload']; out['intent'] = c.get('intent'); out['tools'] = c.get('tools_used'); out['reply'] = c.get('reply_text')
        if p.get('type') == 'interactive':
            it = p['interactive']
            out['buttons'] = [(b['reply']['id'], b['reply']['title']) for b in it['action'].get('buttons', [])] or [(r['id'], r['title']) for s in it['action'].get('sections', []) for r in s['rows']]
    except Exception as e:
        out['error'] = out['error'] or ('no Compose output: %r' % e)
    return out
def show(o, text, button=''):
    print('\n👤 %s%s' % (('[%s] ' % button) if button else '', text))
    print('🤖 (%s, %ss, %s) %s' % (o['intent'], o['dt'], o['exec'], (o['reply'] or ('ERROR ' + str(o['error']))).replace('\n', '\n   ')))
    if o['buttons']: print('   buttons:', ' | '.join('%s' % t for _, t in o['buttons']))
    if o['tools'] and o['tools'] != 'لا شيء': print('   tools: ' + o['tools'].replace('\n', '\n          '))
    sys.stdout.flush()
if __name__ == '__main__':
    phone, text = sys.argv[1], sys.argv[2]
    button = sys.argv[4] if len(sys.argv) > 4 and sys.argv[3] == '--button' else ''
    show(turn(phone, text, button), text, button)
