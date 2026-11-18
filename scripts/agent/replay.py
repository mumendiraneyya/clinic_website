#!/usr/bin/env python3
"""replay.py <phone> <out.md> — replay Orwa's two recorded stress tests (16 and 17 Nov 2026) through the staging agent."""
import sys, json, re, os, chat
turns = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'recorded-turns.json')))
phone, outp = sys.argv[1], sys.argv[2]
lines = []
for i, t in enumerate(turns):
    text = t['text']
    o = chat.turn(phone, text)
    lines.append('\n### %d [%s] USER: %s' % (i + 1, t['label'], text))
    lines.append('AGENT [%s, %ss, exec %s]: %s' % (o['intent'], o['dt'], o['exec'], o['reply'] or ('ERROR ' + str(o['error']))))
    if o['tools'] and o['tools'] != 'لا شيء':
        for l in o['tools'].split('\n'): lines.append('    · ' + l)
    open(outp, 'w').write('\n'.join(lines))
    print(i + 1, t['label'], o['status'], o['dt'], flush=True)
