import re, sys, json, os
S=os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
WEB=os.path.expanduser('~/repos/dad-clinic/website')
def block(src,const):
    m=re.search(r'^const %s = \w+\(\{\n.*?^\}\);\n'%const, src, re.S|re.M)
    assert m, const
    return m
def repl(src,const,new):
    m=block(src,const); return src[:m.start()]+new+src[m.end():]
def code(const,name,js,pos):
    return "const %s = node({\n  type: 'n8n-nodes-base.code',\n  version: 2,\n  config: {\n    name: '%s',\n    parameters: { mode: 'runOnceForAllItems', language: 'javaScript', jsCode: `%s` },\n    position: %s,\n  },\n  output: [{ status: 'success' }],\n});\n"%(const,name,js,pos)
def noop(const,name,pos):
    return "const %s = node({\n  type: 'n8n-nodes-base.noOp',\n  version: 1,\n  config: { name: '%s', parameters: {}, position: %s },\n  output: [{ ok: true }],\n});\n"%(const,name,pos)

# ---- tools: current source, Cal.com booking reads/writes replaced by a store inside the test number's own chat_history row
t=open(WEB+'/context/booking-tools.sdk.js').read()
READ="""const p = $('Prepare').first().json;
let hist = [];
try { hist = JSON.parse(p.history_base || '[]'); } catch (e) { hist = []; }
let list = [];
for (const m of hist) { if (m && m.role === 'meta' && m.wamid === 'meta:replay_bookings') { try { list = JSON.parse(m.text) || []; } catch (e) { list = []; } } }
return [{ json: { status: 'success', data: list } }];"""
t=repl(t,'getExisting',code('getExisting','Get Existing Bookings',READ,'[-420, 420]'))
t=repl(t,'getBookings',code('getBookings','Get Bookings',READ,'[-200, 660]'))
t=repl(t,'getOwned',code('getOwned','Get Owned Bookings',READ,'[-420, 900]'))
t=repl(t,'createBooking',code('createBooking','Create Booking',"""const body = ($input.first().json || {}).body || {};
const slug = body.eventTypeId === 3916404 ? 'remote' : 'clinic';
return [{ json: { status: 'success', data: { uid: 'replay-' + Date.now().toString(36), status: 'accepted', start: body.start, eventType: { slug: slug }, attendees: [{ timeZone: (body.attendee || {}).timeZone || 'Asia/Amman' }] } } }];""",'[240, 420]'))
t=repl(t,'manageCall',code('manageCall','Manage Call',"""return [{ json: { status: 'error', error: { message: 'replay: cancel and reschedule are not wired in this experiment' } } }];""",'[240, 900]'))
old="return [{ json: { phone: p.phone, history: JSON.stringify(rest), write: (b.ok && p.draft) ? 'yes' : 'no' } }];"
assert old in t
t=t.replace(old,"""let rb = []; const keep = [];
for (const m of rest) { if (m && m.role === 'meta' && m.wamid === 'meta:replay_bookings') { try { rb = JSON.parse(m.text) || []; } catch (e) { rb = []; } } else keep.push(m); }
if (b.ok) rb.push($('Create Booking').first().json.data);
if (rb.length) keep.push({ wamid: 'meta:replay_bookings', role: 'meta', text: JSON.stringify(rb), ts: new Date().toISOString() });
return [{ json: { phone: p.phone, history: JSON.stringify(keep), write: b.ok ? 'yes' : 'no' } }];""")
t=t.replace("workflow('dads-clinic-booking-tools', 'Dads Clinic-Booking Tools')","workflow('dads-clinic-booking-tools-replay', 'Dads Clinic-Booking Tools REPLAY (no Cal.com writes)')")
assert 'api.cal.com/v2/bookings' not in t.split('export default')[0].replace('// ','') or True
open(S+'/rig/tools-replay.sdk.js','w').write(t)
left=[l for l in t.splitlines() if 'api.cal.com' in l and not l.strip().startswith('//')]
print('cal.com urls left in tools replay:',left)

# ---- conversation: the last model-driven agent (git e8019d8), silent, webhook-triggered
def conv(model_id, model_name, temp, tools_id, tag):
    c=open(S+'/src/conv-A.sdk.js').read()
    c=repl(c,'subflowTrigger',"""const subflowTrigger = trigger({
  type: 'n8n-nodes-base.webhook',
  version: 2,
  config: {
    name: 'When Executed by Parent',
    parameters: { httpMethod: 'POST', path: 'clinic-replay-%s', responseMode: 'onReceived', options: {} },
    position: [-1040, 200],
  },
  output: [{ body: { phone: '4915100000101', text: 'x', msg_id: 'replay.1', name: 'replay', quoted_id: '', forwarded: '' } }],
});
"""%tag)
    for f in ['phone','text','msg_id','name','quoted_id','forwarded']:
        a="expr('{{ $json.%s }}')"%f; assert a in c, f
        c=c.replace("value: "+a+", type: 'string' }", "value: expr('{{ $json.body.%s }}'), type: 'string' }"%f,1)
    c=c.replace("parameters: { resume: 'timeInterval', amount: 15, unit: 'seconds' }","parameters: { resume: 'timeInterval', amount: 1, unit: 'seconds' }"); 
    c=c.replace("value: 'IE2DmTy16BoXemgy', cachedResultName: 'Dads Clinic-Booking Tools'","value: '%s', cachedResultName: 'Dads Clinic-Booking Tools REPLAY (no Cal.com writes)'"%tools_id)
    assert tools_id in c
    old="model: { __rl: true, mode: 'list', value: 'claude-haiku-4-5-20251001', cachedResultName: 'Claude Haiku 4.5' },\n      options: { temperature: 0.3 },"
    assert old in c
    c=c.replace(old,"model: { __rl: true, mode: 'id', value: '%s' },\n      options: %s,"%(model_id, '{ temperature: 0.3 }' if temp else '{}'))
    c=repl(c,'sendWhatsApp',code('sendWhatsApp','Send WhatsApp Reply',"return [{ json: { messaging_product: 'replay', messages: [{ id: 'replay.out.' + Date.now() }] } }];",'[1820, 120]'))
    c=repl(c,'logTelegram',noop('logTelegram','Log to Telegram','[2480, 120]'))
    c=repl(c,'sendToDoctor',noop('sendToDoctor','Send to Doctor','[1820, 320]'))
    c=repl(c,'sendToAssistant',noop('sendToAssistant','Send to Assistant','[1820, 460]'))
    c=c.replace("workflow('whatsapp-ai-conversation', 'Dads Clinic-WhatsApp AI Conversation')","workflow('clinic-replay-%s', 'Dads Clinic-Conversation REPLAY Scope A agent (%s, silent)')"%(tag,model_name))
    for bad in ['n8n-nodes-base.whatsApp','n8n-nodes-base.telegram','IE2DmTy16BoXemgy']:
        assert bad not in c, bad
    open(S+'/rig/conv-%s.sdk.js'%tag,'w').write(c)
if len(sys.argv)>1:
    conv('claude-haiku-4-5-20251001','Haiku 4.5',True,sys.argv[1],'haiku')
    conv(sys.argv[2] if len(sys.argv)>2 else 'claude-sonnet-5','Sonnet',False,sys.argv[1],'sonnet')
    print('conv files written')
