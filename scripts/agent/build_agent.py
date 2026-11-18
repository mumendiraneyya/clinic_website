#!/usr/bin/env python3
"""build_agent.py <target> — generate the Scope A3′ agent's n8n Workflow SDK sources into context/agent/.

  engine-staging   Dads Clinic-Booking Tools with every Cal.com booking read/write replaced by a store in the
                   test number's own chat_history row (slots stay live). The agent tools call it on staging.
  tools            Dads Clinic-Agent Tools: state (meta:agent), pending action + commit guard, relative times.
                   One pure function (scripts/agent/step.js) pasted into four Code nodes; up to three engine calls.
  conversation     The WhatsApp conversation with the agent node (Sonnet-class, thinking on) and the tools attached,
                   derived from the generated A2 source so debounce, logging, sending and routing stay identical.

Options: --staging (silent: webhook trigger, no WhatsApp/Telegram sends) --engine <workflow id> --tools <workflow id>
Design: second brain, context/orwatech/dad-clinic.md § Scope A3′. Edit this generator and step.js, never the output.
"""
import re, sys, os, argparse

HERE = os.path.dirname(os.path.abspath(__file__))
WEB = os.path.dirname(os.path.dirname(HERE))
OUT = os.path.join(WEB, 'context', 'agent')
LIVE_ENGINE = 'IE2DmTy16BoXemgy'

def js_literal(code):
    # n8n 2.48's SDK parser mangles an array literal that starts with a single-quoted string: keep a space after [ and before ]
    code = code.replace("['", "[ '").replace("']", "' ]")
    return code.replace('\\', '\\\\').replace('`', '\\`').replace('${', '\\${')

def block(src, const):
    m = re.search(r'^const %s = \w+\(\{\n.*?^\}\);\n' % re.escape(const), src, re.S | re.M)
    assert m, 'block not found: ' + const
    return m

def repl(src, const, new):
    m = block(src, const)
    return src[:m.start()] + new + src[m.end():]

def drop(src, const):
    return repl(src, const, '')

def code_node(var, name, code, pos, output='{ ok: true }'):
    return ("const %s = node({\n  type: 'n8n-nodes-base.code',\n  version: 2,\n  config: {\n    name: '%s',\n    parameters: { mode: 'runOnceForAllItems', language: 'javaScript', jsCode: `%s` },\n    position: [%d, %d],\n  },\n  output: [%s],\n});\n"
            % (var, name, js_literal(code), pos[0], pos[1], output))

def noop(var, name, pos):
    return "const %s = node({\n  type: 'n8n-nodes-base.noOp',\n  version: 1,\n  config: { name: '%s', parameters: {}, position: [%d, %d] },\n  output: [{ ok: true }],\n});\n" % (var, name, pos[0], pos[1])

def if_node(var, name, left, right, pos):
    return ("const %s = node({\n  type: 'n8n-nodes-base.if',\n  version: 2.2,\n  config: {\n    name: '%s',\n    parameters: {\n      conditions: {\n        options: { caseSensitive: true, leftValue: '', typeValidation: 'loose', version: 2 },\n        conditions: [{ id: 'c1', leftValue: expr('{{ %s }}'), rightValue: '%s', operator: { type: 'string', operation: 'equals' } }],\n        combinator: 'and',\n      },\n      options: {},\n    },\n    position: [%d, %d],\n  },\n  output: [{ need: 'yes' }],\n});\n"
            % (var, name, left, right, pos[0], pos[1]))

def schema_literal(fields):
    return ',\n'.join("  { id: '%s', displayName: '%s', required: false, defaultMatch: false, display: true, canBeUsedToMatch: true, type: 'string', removed: false }" % (f, f) for f in fields)

def quotes_fix(s):
    # n8n 2.48's SDK parser rejects single-quoted strings inside matchingColumns arrays
    s = re.sub(r"matchingColumns: \['(\w+)'\]", r'matchingColumns: ["\1"]', s)
    out = []
    for line in s.split('\n'):
        if line.startswith('  output: ['):  # sample outputs: plain data, safe to requote
            line = re.sub(r"'([^'\"\\\\]*)'", r'"\1"', line)
        out.append(line)
    return '\n'.join(out)

HIST_TABLE = "{ __rl: true, mode: 'list', value: 'gsAdL9PoCUSCk2aG', cachedResultName: 'chat_history' }"

def upsert_node(var, name, pos):
    return ("""const %s = node({
  type: 'n8n-nodes-base.dataTable',
  version: 1.1,
  config: {
    name: '%s',
    parameters: {
      operation: 'upsert',
      dataTableId: HIST_TABLE,
      matchType: 'allConditions',
      filters: { conditions: [{ keyName: 'phone', condition: 'eq', keyValue: expr('{{ $json.phone }}') }] },
      columns: {
        mappingMode: 'defineBelow',
        value: { phone: expr('{{ $json.phone }}'), history: expr('{{ $json.history }}') },
        matchingColumns: ["phone"],
        schema: [
          { id: 'phone', displayName: 'phone', required: false, defaultMatch: false, display: true, type: 'string', readOnly: false, removed: false },
          { id: 'history', displayName: 'history', required: false, defaultMatch: false, display: true, type: 'string', readOnly: false, removed: false },
        ],
        attemptToConvertTypes: false,
        convertFieldsToString: false,
      },
      options: {},
    },
    alwaysOutputData: true,
    position: [%d, %d],
  },
  output: [{ phone: '966500000000', history: '[]' }],
});
""" % (var, name, pos[0], pos[1]))

def get_node(var, name, phone_expr, pos):
    return ("""const %s = node({
  type: 'n8n-nodes-base.dataTable',
  version: 1.1,
  config: {
    name: '%s',
    parameters: {
      operation: 'get',
      dataTableId: HIST_TABLE,
      matchType: 'allConditions',
      filters: { conditions: [{ keyName: 'phone', condition: 'eq', keyValue: expr("%s") }] },
      returnAll: false,
      limit: 1,
    },
    alwaysOutputData: true,
    position: [%d, %d],
  },
  output: [{ phone: '966500000000', history: '[]' }],
});
""" % (var, name, phone_expr, pos[0], pos[1]))

# =============================================================================================== engine (staging)
STORE_READ = """const p = $('Prepare').first().json;
let hist = [];
try { hist = JSON.parse(p.history_base || '[]'); } catch (e) { hist = []; }
let list = [];
for (const m of hist) { if (m && m.role === 'meta' && m.wamid === 'meta:replay_bookings') { try { list = JSON.parse(m.text) || []; } catch (e) { list = []; } } }
return [{ json: { status: 'success', data: list } }];"""

def build_engine_staging():
    t = open(os.path.join(WEB, 'context', 'booking-tools.sdk.js')).read()
    t = repl(t, 'getExisting', code_node('getExisting', 'Get Existing Bookings', STORE_READ, (-420, 420), "{ status: 'success', data: [] }"))
    t = repl(t, 'getBookings', code_node('getBookings', 'Get Bookings', STORE_READ, (-200, 660), "{ status: 'success', data: [] }"))
    t = repl(t, 'getOwned', code_node('getOwned', 'Get Owned Bookings', STORE_READ, (-420, 900), "{ status: 'success', data: [] }"))
    t = repl(t, 'createBooking', code_node('createBooking', 'Create Booking', """const body = ($input.first().json || {}).body || {};
const slug = body.eventTypeId === 3916404 ? 'remote' : 'clinic';
return [{ json: { status: 'success', data: { uid: 'replay-' + Date.now().toString(36), status: 'accepted', start: body.start, eventType: { slug: slug }, attendees: [{ timeZone: (body.attendee || {}).timeZone || 'Asia/Amman' }] } } }];""", (240, 420), "{ status: 'success', data: { uid: 'replay-1' } }"))
    t = repl(t, 'manageCall', code_node('manageCall', 'Manage Call', """const q = $input.first().json || {};
const p = $('Prepare').first().json;
if (p.manage === 'cancel') return [{ json: { status: 'success', data: { uid: q.uid, status: 'cancelled' } } }];
return [{ json: { status: 'success', data: { uid: 'replay-' + Date.now().toString(36), status: 'accepted', start: (q.body || {}).start } } }];""", (240, 900), "{ status: 'success', data: { uid: 'replay-1' } }"))
    old = "return [{ json: { phone: p.phone, history: JSON.stringify(rest), write: (b.ok && p.draft) ? 'yes' : 'no' } }];"
    assert old in t
    t = t.replace(old, """let rb = []; const keep = [];
for (const m of rest) { if (m && m.role === 'meta' && m.wamid === 'meta:replay_bookings') { try { rb = JSON.parse(m.text) || []; } catch (e) { rb = []; } } else keep.push(m); }
if (b.ok) rb.push($('Create Booking').first().json.data);
if (rb.length) keep.push({ wamid: 'meta:replay_bookings', role: 'meta', text: JSON.stringify(rb), ts: new Date().toISOString() });
return [{ json: { phone: p.phone, history: JSON.stringify(keep), write: b.ok ? 'yes' : 'no' } }];""")
    extra = code_node('replayStore', 'Replay Store Row', """const p = $('Prepare').first().json;
const f = $('Format Manage').first().json || {};
let hist = [];
try { hist = JSON.parse(p.history_base || '[]'); } catch (e) { hist = []; }
let rb = []; const keep = [];
for (const m of hist) { if (m && m.role === 'meta' && m.wamid === 'meta:replay_bookings') { try { rb = JSON.parse(m.text) || []; } catch (e) { rb = []; } } else keep.push(m); }
if (f.ok && p.manage === 'cancel') rb = rb.filter((b) => b && b.uid !== p.uid);
if (f.ok && p.manage === 'reschedule') { for (const b of rb) { if (b && b.uid === p.uid) { b.uid = f.uid; b.start = p.manage_body.start; } } }
keep.push({ wamid: 'meta:replay_bookings', role: 'meta', text: JSON.stringify(rb), ts: new Date().toISOString() });
return [{ json: { phone: p.phone, history: JSON.stringify(keep) } }];""", (640, 900), "{ phone: '966500000000', history: '[]' }")
    extra += upsert_node('replaySave', 'Replay Store Save', (860, 900))
    extra += code_node('replayReturn', 'Return Manage', "return [{ json: $('Format Manage').first().json }];", (1080, 900))
    m = re.search(r'^export default workflow\(', t, re.M)
    t = t[:m.start()] + extra + '\n' + t[m.start():]
    assert 'manageCall.to(formatManage)' in t
    t = t.replace('manageCall.to(formatManage)', 'manageCall.to(formatManage.to(replayStore.to(replaySave.to(replayReturn))))')
    t = t.replace("workflow('dads-clinic-booking-tools', 'Dads Clinic-Booking Tools')", "workflow('dads-clinic-booking-engine-staging', 'Dads Clinic-Booking Engine STAGING (no Cal.com writes)')")
    t = quotes_fix(t)
    live_calls = [l for l in t.splitlines() if 'api.cal.com' in l and l.strip().startswith('url:')]
    assert 'n8n-nodes-base.httpRequest' in t and t.count("type: 'n8n-nodes-base.httpRequest'") == 1, 'more than one HTTP node left'
    assert live_calls == ["      url: 'https://api.cal.com/v2/slots',"], live_calls
    return t

# =============================================================================================== agent tools
TOOL_IN = ['tool', 'phone', 'user_text', 'button', 'type', 'when', 'hint', 'first_name', 'last_name', 'gender', 'notes', 'offset', 'to', 'body', 'options']
ENGINE_IN = ['action', 'phone', 'type', 'from', 'to', 'hint', 'pick', 'timezone', 'start_iso', 'first_name', 'last_name', 'gender', 'notes', 'trusted', 'uid']

def step_code(k):
    step = open(os.path.join(HERE, 'step.js')).read()
    gather = """const inp = $('When Executed by Parent').first().json || {};
const row = $('Load State').first().json || {};
let history = [];
try { history = JSON.parse(row.history || '[]'); } catch (e) { history = []; }
if (!Array.isArray(history)) history = [];
let state = null;
for (const m of history) { if (m && m.role === 'meta' && m.wamid === 'meta:agent') { try { state = JSON.parse(m.text); } catch (e) { state = null; } } }
const T = (v) => (v == null ? '' : String(v));
const ctx = { tool: T(inp.tool), phone: T(inp.phone), user_text: T(inp.user_text), button: T(inp.button), now: new Date().toISOString(),
  a: { type: T(inp.type), when: T(inp.when), hint: T(inp.hint), first_name: T(inp.first_name), last_name: T(inp.last_name), gender: T(inp.gender), notes: T(inp.notes), offset: T(inp.offset), to: T(inp.to), body: T(inp.body), options: T(inp.options) } };
const R = [];
"""
    for i in range(1, k):
        gather += "R.push($('Call %d').first().json || {});\n" % i
    tail = """
let out;
try { out = step(ctx, state, R); } catch (e) { out = { done: { result: { ok: false, error: 'tool_crashed', error_ar: 'تعذّر إتمام الطلب الآن. يمكن الحجز من https://abuobaydatajjarrah.com/bookings/ أو الاتصال بالعيادة على 0798872899.', detail: String(e && e.message).slice(0, 200) }, state: state || {} } }; }
if (out.call && %s) return [{ json: { need: 'yes', phone: ctx.phone, call: out.call } }];
if (out.call) out = { done: { result: { ok: false, error: 'too_many_steps', error_ar: 'تعذّر إتمام الطلب الآن.' }, state: state || {} } };
return [{ json: { need: 'no', phone: ctx.phone, tool: ctx.tool, result: out.done.result, state_json: JSON.stringify(out.done.state) } }];""" % ('true' if k <= 3 else 'false')
    return step + '\n' + gather + tail

def call_node(k, engine_id, pos):
    mapping = ',\n'.join("          %s: expr('{{ $json.call.%s || \"\" }}')" % (f, f) for f in ENGINE_IN)
    return ("""const call%d = node({
  type: 'n8n-nodes-base.executeWorkflow',
  version: 1.3,
  config: {
    name: 'Call %d',
    parameters: {
      workflowId: { __rl: true, mode: 'list', value: '%s', cachedResultName: 'booking engine' },
      workflowInputs: {
        mappingMode: 'defineBelow',
        value: {
%s
        },
        matchingColumns: [],
        schema: ENGINE_SCHEMA,
        attemptToConvertTypes: false,
        convertFieldsToString: true,
      },
      options: { waitForSubWorkflow: true },
    },
    onError: 'continueRegularOutput',
    position: [%d, %d],
  },
  output: [{ ok: true }],
});
""" % (k, k, engine_id, mapping, pos[0], pos[1]))

def build_tools(engine_id, staging):
    name = 'Dads Clinic-Agent Tools' + (' STAGING' if staging else '')
    p = []
    p.append("""import { workflow, node, trigger, expr } from '@n8n/workflow-sdk';

// GENERATED by scripts/agent/build_agent.py — edit the generator and scripts/agent/step.js, not this file.
// %s — the tools of the WhatsApp agent (Scope A3′, Nov 2026). Every tool call of the agent node lands here
// with `tool` fixed by its tool node, `phone`/`user_text`/`button` injected by the conversation (never by the
// model) and the rest filled by the model. The pure function step() decides; up to three calls go to the booking
// engine (%s); the patient's state lives in the chat_history row as the meta entry `meta:agent`.
// Nothing changes in the calendar except through tool=commit, which needs a confirm tap or an explicit yes.

const HIST_TABLE = %s;
const ENGINE_SCHEMA = [
%s
];
""" % (name, engine_id, HIST_TABLE, schema_literal(ENGINE_IN)))
    values = ',\n'.join("          { name: '%s', type: 'string' }" % f for f in TOOL_IN)
    p.append("""const toolsTrigger = trigger({
  type: 'n8n-nodes-base.executeWorkflowTrigger',
  version: 1.1,
  config: {
    name: 'When Executed by Parent',
    parameters: {
      inputSource: 'workflowInputs',
      workflowInputs: {
        values: [
%s
        ],
      },
    },
    position: [-1100, 200],
  },
  output: [{ tool: 'my_booking', phone: '966500000000', user_text: '', button: '' }],
});
""" % values)
    p.append(get_node('loadState', 'Load State', "{{ $('When Executed by Parent').first().json.phone }}", (-880, 200)))
    x = -660
    for k in range(1, 5):
        p.append(code_node('step%d' % k, 'Step %d' % k, step_code(k), (x, 200), "{ need: 'no', phone: '966500000000', tool: 'my_booking', result: { ok: true }, state_json: 'x' }"))
        if k <= 3:
            p.append(if_node('need%d' % k, 'Need %d?' % k, '$json.need', 'yes', (x + 220, 200)))
            p.append(call_node(k, engine_id, (x + 440, 100)))
        x += 660
    p.append(code_node('finish', 'Finish', """let f = null;
for (const n of ['Step 4', 'Step 3', 'Step 2', 'Step 1']) { try { if ($(n).isExecuted) { const j = $(n).first().json; if (j && j.need === 'no') { f = j; break; } } } catch (e) {} }
if (!f) f = { phone: $('When Executed by Parent').first().json.phone, tool: '', result: { ok: false, error: 'no_result', error_ar: 'تعذّر إتمام الطلب الآن.' }, state_json: '' };
return [{ json: f }];""", (x, 200), "{ need: 'no', phone: '966500000000', result: { ok: true }, state_json: 'x' }"))
    p.append(get_node('reload', 'Reload History', "{{ $('Finish').first().json.phone }}", (x + 220, 200)))
    p.append(code_node('stateRow', 'State Row', """const f = $('Finish').first().json;
const row = $input.first().json || {};
let history = [];
try { history = JSON.parse(row.history || '[]'); } catch (e) { history = []; }
if (!Array.isArray(history)) history = [];
const rest = history.filter((m) => !(m && m.role === 'meta' && m.wamid === 'meta:agent'));
if (f.state_json) rest.push({ wamid: 'meta:agent', role: 'meta', text: f.state_json, ts: new Date().toISOString() });
return [{ json: { phone: f.phone, history: JSON.stringify(rest) } }];""", (x + 440, 200), "{ phone: '966500000000', history: '[]' }"))
    p.append(upsert_node('saveState', 'Save State', (x + 660, 200)))
    p.append(code_node('ret', 'Return', "return [{ json: $('Finish').first().json.result }];", (x + 880, 200)))
    p.append("""export default workflow('%s', '%s')
  .add(toolsTrigger)
  .to(loadState)
  .to(step1)
  .to(need1.onTrue(call1.to(step2)).onFalse(finish))
  .add(step2)
  .to(need2.onTrue(call2.to(step3)).onFalse(finish))
  .add(step3)
  .to(need3.onTrue(call3.to(step4)).onFalse(finish))
  .add(step4)
  .to(finish)
  .add(finish)
  .to(reload)
  .to(stateRow)
  .to(saveState)
  .to(ret);
""" % ('dads-clinic-agent-tools' + ('-staging' if staging else ''), name))
    return quotes_fix('\n'.join(p))

# =============================================================================================== conversation
# (tool name, description for the model, {model-filled field: (description, default)})
AGENT_TOOLS = [
    ('find_slots', 'المواعيد المتاحة فعليًا من تقويم العيادة — المصدر الوحيد لأيام العمل وساعاته ولأي وقت. يفهم كلام المريض عن اليوم والوقت كما هو (الثلاثاء عشرة وثلث، بكرة الساعة ٣، بعد ساعة أو ساعتين، حوالي الأربعة، أقرب موعد) ويحسب كل شيء بنفسه. إن وجد الوقت المطلوب حفظه كوقت مختار؛ وإلا أعاد أقرب الأوقات مع أزرار. وقت بلا يوم يُفهم في اليوم الذي يدور عنه الحديث.', {
        'type': ('clinic للموعد في العيادة أو remote للاستشارة عن بُعد بالفيديو. اتركه فارغًا إن لم يحدد المريض النوع في هذه الرسالة (يبقى النوع الجاري). لا تستنتج remote من بلد المريض', ''),
        'when': ('كلام المريض عن اليوم و/أو الوقت كما كتبه دون أي تفسير أو تحويل؛ فارغ لعرض الأيام المتاحة أو عندما يضغط المريض زر وقت أو يوم', ''),
        'hint': ('إجابة المريض عن سؤال التوقيت كما كتبها؛ فارغ إن لم يُسأل', '')}),
    ('my_booking', 'موعد المريض القائم (إن وُجد) مع الوقت المتبقي عليه بالكلمات. استخدمها عند أي سؤال عن موعده: متى، أين، كم بقي، هل عندي موعد.', {}),
    ('propose_booking', 'يعرض على المريض بطاقة تأكيد لحجز الوقت المختار (الذي وجدته find_slots). لا يحجز شيئًا. يحتاج الاسم الأول واسم العائلة والجنس؛ ما كان معروفًا من قبل يُستعمل تلقائيًا.', {
        'first_name': ('الاسم الأول للمريض إن ذكره؛ وإلا فارغ', ''),
        'last_name': ('اسم العائلة إن ذكره؛ وإلا فارغ', ''),
        'gender': ('ذكر أو أنثى إن ذكره المريض أو كان واضحًا من كلامه؛ وإلا فارغ', ''),
        'notes': ('سبب الزيارة كما ذكره المريض في المحادثة، بجملة قصيرة وبكلماته (مثل: ألم في البطن منذ يومين)، ليقرأه الطبيب قبل الموعد. دون تشخيص أو استنتاج منك. فارغ إن لم يذكر سببًا', '')}),
    ('propose_move', 'يعرض بطاقة تأكيد لنقل موعد المريض القائم إلى يوم أو وقت آخر يسميه. لا ينقل شيئًا. وقت بلا يوم يُفهم في يوم موعده الحالي.', {
        'when': ('كلام المريض عن اليوم و/أو الوقت الجديد كما كتبه؛ فارغ عندما يضغط زر وقت أو عندما يكون الوقت قد وُجد للتو عبر find_slots', '')}),
    ('propose_shift', 'يعرض تأخير أو تقديم موعد المريض القائم بمقدار يسميه (ساعة بعدين، نص ساعة قبل، شوي بعدين). يحسب الوقت الجديد بنفسه ويعرض بطاقة تأكيد أو أزرارًا بالأقرب. لا ينقل شيئًا.', {
        'offset': ('كلام المريض عن المقدار والاتجاه كما كتبه، مثل: ساعة بعدين، أبكر بنص ساعة، شوي بعدين', '')}),
    ('propose_switch', 'يعرض بطاقة تأكيد لتحويل موعد المريض القائم بين العيادة والاستشارة عن بُعد بالفيديو في الوقت نفسه. لا يحوّل شيئًا.', {
        'to': ('clinic أو remote: النوع الذي يريد المريض التحويل إليه', ''),
        'first_name': ('الاسم الأول إن ذكره؛ وإلا فارغ', ''),
        'last_name': ('اسم العائلة إن ذكره؛ وإلا فارغ', ''),
        'gender': ('ذكر أو أنثى إن عُرف؛ وإلا فارغ', ''),
        'notes': ('سبب الزيارة كما ذكره المريض في المحادثة، بجملة قصيرة وبكلماته (مثل: ألم في البطن منذ يومين)، ليقرأه الطبيب قبل الموعد. دون تشخيص أو استنتاج منك. فارغ إن لم يذكر سببًا', ''),
        'hint': ('إجابة المريض عن سؤال التوقيت إن سُئل؛ وإلا فارغ', '')}),
    ('propose_cancel', 'يعرض بطاقة تأكيد لإلغاء موعد المريض القائم. لا يلغي شيئًا.', {}),
    ('commit', 'ينفّذ الإجراء المعروض في بطاقة التأكيد (حجز، نقل، تحويل، إلغاء). استدعها فقط عندما يكتب المريض موافقة صريحة (نعم، أكيد، تمام، موافق) على بطاقة تأكيد معروضة؛ الأداة ترفض إن لم يكن قد وافق. ضغط زر التأكيد يُنفَّذ تلقائيًا دون استدعائك.', {}),
    ('send_choices', 'يرسل للمريض رسالة بأزرار اختيار تكتبها أنت (حتى ٣ أزرار، أو قائمة حتى ١٠ عناصر)، مثل: في العيادة أم عن بُعد؟ لا تستخدمها لتأكيد حجز أو تغيير (لذلك بطاقات التأكيد)، ولا لعرض أوقات (تلك تأتي من أدوات المواعيد).', {
        'body': ('نص الرسالة الذي يظهر فوق الأزرار', ''),
        'options': ('عناوين الخيارات مفصولة بالرمز | ، كل عنوان ٢٠ حرفًا على الأكثر', '')}),
]

def tool_node(i, name, desc, fields, tools_wf):
    lines = ["          tool: '%s'" % name,
             "          phone: PHONE_FROM_PARENT",
             "          user_text: expr(\"{{ $('Claim & Assemble').first().json.assembledText }}\")",
             "          button: expr(\"{{ $('Claim & Assemble').first().json.button }}\")"]
    for f in TOOL_IN[4:]:
        if f in fields:
            d, dflt = fields[f]
            lines.append("          %s: fromAi('%s', '%s', 'string', '%s')" % (f, f, d.replace("'", "\\'"), dflt))
        else:
            lines.append("          %s: ''" % f)
    return ("""const tool_%s = tool({
  type: '@n8n/n8n-nodes-langchain.toolWorkflow',
  version: 2.2,
  config: {
    name: '%s',
    parameters: {
      description: '%s',
      source: 'database',
      workflowId: AGENT_TOOLS_WF,
      workflowInputs: {
        mappingMode: 'defineBelow',
        value: {
%s
        },
        matchingColumns: [],
        schema: AGENT_TOOL_SCHEMA,
        attemptToConvertTypes: false,
        convertFieldsToString: true,
      },
    },
    position: [%d, 420],
  },
});
""" % (name, name, desc.replace("'", "\\'"), ',\n'.join(lines), 1500 + i * 140))

BUILD_PROMPT = open(os.path.join(HERE, 'build_prompt.js')).read() if os.path.exists(os.path.join(HERE, 'build_prompt.js')) else ''
COMPOSE = open(os.path.join(HERE, 'compose.js')).read() if os.path.exists(os.path.join(HERE, 'compose.js')) else ''

def build_conversation(tools_wf, staging, model, effort):
    c = open(os.path.join(WEB, 'context', 'whatsapp-ai-conversation.sdk.js')).read()
    # header: imports + constants
    c = re.sub(r"^import \{[^}]*\} from '@n8n/workflow-sdk';", "import { workflow, node, trigger, tool, fromAi, languageModel, switchCase, expr } from '@n8n/workflow-sdk';", c, count=1, flags=re.M)
    m = block(c, 'subflowTrigger')
    consts = ("""// A3′ (Nov 2026): the agent node with tools attached again; state and guards live in the tools workflow.
const AGENT_TOOLS_WF = { __rl: true, mode: 'list', value: '%s', cachedResultName: 'Dads Clinic-Agent Tools' };
const PHONE_FROM_PARENT = expr("{{ $('Claim & Assemble').first().json.phone }}");
const AGENT_TOOL_SCHEMA = [
%s
];

""" % (tools_wf, schema_literal(TOOL_IN)))
    c = c[:m.start()] + consts + c[m.start():]
    c, n = re.subn(r"^const TOOLS_WF = .*\n", '', c, flags=re.M)   # the A2 pointer at the live booking tools: unused here
    assert n == 1
    for dead in ['decide', 'needTool1', 'toolCall1', 'decide2', 'needTool2', 'toolCall2', 'stateRow', 'saveState']:
        c = drop(c, dead)
    c = repl(c, 'buildPrompt', code_node('buildPrompt', 'Build Prompt', BUILD_PROMPT, (1160, 120), "{ phone: '962790000000', text: 'x', systemMessage: '...', isFirst: false, direct: 'no', direct_tool: '' }"))
    c = repl(c, 'claudeModel', """const claudeModel = languageModel({
  type: '@n8n/n8n-nodes-langchain.lmChatAnthropic',
  version: 1.6,
  config: {
    name: 'Claude Model',
    parameters: { model: { __rl: true, mode: 'id', value: '%s' }, options: { thinkingMode: 'adaptive', effort: '%s', promptCaching: '5m' } },
    credentials: { anthropicApi: CRED_ANTHROPIC },
    position: [1380, 420],
  },
});
""" % (model, effort))
    c = repl(c, 'isButton', if_node('isDirect', 'Is Confirm Tap?', '$json.direct', 'yes', (1380, 120)))
    tools_src = ''.join(tool_node(i, n, d, f, tools_wf) for i, (n, d, f) in enumerate(AGENT_TOOLS))
    direct_map = ',\n'.join(["          tool: expr('{{ $json.direct_tool }}')", "          phone: expr('{{ $json.phone }}')", "          user_text: ''", "          button: expr(\"{{ $('Claim & Assemble').first().json.button }}\")"] + ["          %s: ''" % f for f in TOOL_IN[4:]])
    agent = ("""const clinicAgent = node({
  type: '@n8n/n8n-nodes-langchain.agent',
  version: 3.1,
  config: {
    name: 'Clinic AI Assistant',
    parameters: {
      promptType: 'define',
      text: expr('{{ $json.text }}'),
      hasOutputParser: false,
      options: { systemMessage: expr('{{ $json.systemMessage }}'), maxIterations: 8, returnIntermediateSteps: true, enableStreaming: false },
    },
    subnodes: { model: claudeModel, tools: [%s] },
    onError: 'continueRegularOutput',
    position: [1600, 240],
  },
  output: [{ output: 'x', intermediateSteps: [] }],
});

const directTool = node({
  type: 'n8n-nodes-base.executeWorkflow',
  version: 1.3,
  config: {
    name: 'Direct Tool',
    parameters: {
      workflowId: AGENT_TOOLS_WF,
      workflowInputs: {
        mappingMode: 'defineBelow',
        value: {
%s
        },
        matchingColumns: [],
        schema: AGENT_TOOL_SCHEMA,
        attemptToConvertTypes: false,
        convertFieldsToString: true,
      },
      options: { waitForSubWorkflow: true },
    },
    onError: 'continueRegularOutput',
    position: [1600, 0],
  },
  output: [{ ok: true, done: 'booked', message_ar: '...' }],
});
""" % (', '.join('tool_' + n for n, _, _ in AGENT_TOOLS), direct_map))
    c = repl(c, 'clinicAgent', tools_src + agent)
    c = repl(c, 'compose', code_node('compose', 'Compose', COMPOSE, (3140, 120), "{ phone: '962790000000', payload: {}, reply_text: '...', intent: 'info', mood: '-', state_summary: 'idle', tools_used: 'لا شيء' }"))
    old_wire = c[c.index("  .to(isButton.onTrue(decide).onFalse(clinicAgent.to(decide)))"):c.index("  .add(compose)\n  .to(sendMessage)")]
    c = c.replace(old_wire, "  .to(isDirect.onTrue(directTool.to(compose)).onFalse(clinicAgent.to(compose)))\n")
    assert "  .to(stateRow)\n  .to(saveState)\n" in c
    c = c.replace("  .to(stateRow)\n  .to(saveState)\n", "")
    c = c.replace("workflow('whatsapp-ai-conversation', 'Dads Clinic-WhatsApp AI Conversation')", "workflow('whatsapp-agent-conversation%s', 'Dads Clinic-WhatsApp Agent Conversation%s')" % ('-staging' if staging else '', ' STAGING (silent)' if staging else ''))
    c = c.replace('// GENERATED by scripts/build-conversation-sdk.py — edit the generator, not this file.', '// GENERATED by scripts/agent/build_agent.py from the A2 source — edit the generator, not this file.')
    if staging:
        c = repl(c, 'subflowTrigger', """const subflowTrigger = trigger({
  type: 'n8n-nodes-base.webhook',
  version: 2,
  config: {
    name: 'When Executed by Parent',
    parameters: { httpMethod: 'POST', path: 'clinic-agent-staging', responseMode: 'onReceived', options: {} },
    position: [-1040, 200],
  },
  output: [{ body: { phone: '4915100000101', text: 'x', msg_id: 'replay.1', name: 'replay', quoted_id: '', forwarded: '' } }],
});
""")
        for f in ['phone', 'text', 'msg_id', 'name', 'quoted_id', 'forwarded']:
            a = "expr('{{ $json.%s }}')" % f
            assert a in c, f
            c = c.replace("value: " + a + ", type: 'string' }", "value: expr('{{ $json.body.%s }}'), type: 'string' }" % f, 1)
        c, n = re.subn(r"parameters: \{ resume: 'timeInterval', amount: \d+, unit: 'seconds' \}", "parameters: { resume: 'timeInterval', amount: 1, unit: 'seconds' }", c)
        assert n == 1
        c = repl(c, 'sendMessage', code_node('sendMessage', 'Send WhatsApp Message', "return [{ json: { messaging_product: 'staging', messages: [{ id: 'staging.out.' + Date.now() }] } }];", (3360, 120)))
        c = repl(c, 'logTelegram', noop('logTelegram', 'Log to Telegram', (4460, 120)))
        c = repl(c, 'sendToDoctor', noop('sendToDoctor', 'Send to Doctor', (3360, 320)))
        c = repl(c, 'sendToAssistant', noop('sendToAssistant', 'Send to Assistant', (3360, 460)))
        for bad in ['graph.facebook.com', "n8n-nodes-base.telegram'", LIVE_ENGINE]:
            assert bad not in c, 'staging still has ' + bad
    return quotes_fix(c)

if __name__ == '__main__':
    ap = argparse.ArgumentParser()
    ap.add_argument('target', choices=['engine-staging', 'tools', 'conversation'])
    ap.add_argument('--staging', action='store_true')
    ap.add_argument('--engine', default=LIVE_ENGINE)
    ap.add_argument('--tools', default='')
    ap.add_argument('--model', default='claude-sonnet-5-5')
    ap.add_argument('--effort', default='medium')
    a = ap.parse_args()
    os.makedirs(OUT, exist_ok=True)
    if a.target == 'engine-staging':
        src, fn = build_engine_staging(), 'booking-engine-staging.sdk.js'
    elif a.target == 'tools':
        src, fn = build_tools(a.engine, a.staging), 'agent-tools%s.sdk.js' % ('-staging' if a.staging else '')
    else:
        assert a.tools, '--tools <agent tools workflow id> is required'
        assert BUILD_PROMPT and COMPOSE, 'build_prompt.js / compose.js missing'
        src, fn = build_conversation(a.tools, a.staging, a.model, a.effort), 'whatsapp-agent-conversation%s.sdk.js' % ('-staging' if a.staging else '')
    open(os.path.join(OUT, fn), 'w').write(src)
    print(os.path.join(OUT, fn), len(src.splitlines()), 'lines')
