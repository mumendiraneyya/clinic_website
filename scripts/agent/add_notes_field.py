#!/usr/bin/env python3
"""add_notes_field.py [--live] — one-off (18 Nov 2026): add the `notes` input to the existing agent tools and conversation
workflows by update operations (n8n 2.48 no longer takes whole-code updates), keeping their ids."""
import sys, json, copy, mcp
ids = json.load(open('ids.json')); live = '--live' in sys.argv; sfx = '' if live else '_staging'
DESC = 'سبب الزيارة كما ذكره المريض في المحادثة، بجملة قصيرة وبكلماته (مثل: ألم في البطن منذ يومين)، ليقرأه الطبيب قبل الموعد. دون تشخيص أو استنتاج منك. فارغ إن لم يذكر سببًا'
def nodes(w):
    d = mcp.call('get_workflow_details', {'workflowId': w}); d = d.get('workflow') or d; return d['nodes']
# --- tools: the trigger's declared inputs
tw = ids['tools' + sfx]
trig = [n for n in nodes(tw) if n['name'] == 'When Executed by Parent'][0]
wi = copy.deepcopy(trig['parameters']['workflowInputs'])
if not any(v['name'] == 'notes' for v in wi['values']):
    wi['values'].append({'name': 'notes', 'type': 'string'})
    print('tools trigger:', json.dumps(mcp.call('update_workflow', {'workflowId': tw, 'operations': [{'type': 'setNodeParameter', 'nodeName': 'When Executed by Parent', 'path': '/workflowInputs', 'value': wi}]}), ensure_ascii=False)[:160])
# --- conversation: every node that calls the tools passes `notes`
cw = ids['conversation' + sfx]; ops = []
for n in nodes(cw):
    wi = (n.get('parameters') or {}).get('workflowInputs')
    if not wi or 'value' not in wi or 'tool' not in wi['value']: continue
    wi = copy.deepcopy(wi)
    if n['name'] in ('propose_booking', 'propose_switch'):
        assert "'" not in DESC
        wi['value']['notes'] = "={{ /*n8n-auto-generated-fromAI-override*/ $fromAI('notes', '%s', 'string', '') }}" % DESC
    else:
        wi['value']['notes'] = ''
    if not any(s.get('id') == 'notes' for s in wi.get('schema', [])):
        proto = copy.deepcopy(wi['schema'][-1]); proto['id'] = 'notes'; proto['displayName'] = 'notes'; wi['schema'].append(proto)
    ops.append({'type': 'setNodeParameter', 'nodeName': n['name'], 'path': '/workflowInputs', 'value': wi})
    if n['name'] == 'propose_booking': print('sample mapping:', wi['value']['notes'][:160])
r = mcp.call('update_workflow', {'workflowId': cw, 'operations': ops})
print('conversation:', len(ops), 'nodes →', json.dumps({k: r.get(k) for k in ('appliedOperations', '_err', '_text')}, ensure_ascii=False)[:300])
