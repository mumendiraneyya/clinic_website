import sys, json, time, re, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import turn as T
wf, phone, tag = sys.argv[1:4]
S=os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
turns=json.load(open(S+'/exec/turns.json'))
T.init()
log=[]
def go(label, text, rec):
    for attempt in range(2):
        try:
            r,dt=T.turn(wf, phone, text, len(log)); break
        except Exception as e:
            r,dt={'_exc':str(e)},0; time.sleep(3); T.init()
    log.append({'label':label,'text':text,'rec_id':rec,'exec':r.get('executionId'),'status':r.get('status'),'err':r.get('error') or r.get('_exc') or r.get('_err'),'dt':round(dt,1)})
    print(tag, label, r.get('executionId'), r.get('status'), round(dt,1), flush=True)
    json.dump(log, open(S+'/rig/run-%s.json'%tag,'w'), ensure_ascii=False, indent=1)
    time.sleep(1)
go('setup','امسح المحادثة',None)
for t in turns:
    txt=t['in']['text']
    txt=re.sub(r'^\[button:[^\]]*\]\s*','',txt)
    if t['id']==162436: txt='عروة ديرانية'
    go(('T1' if t['day']=='2026-11-16' else 'T2'), txt, t['id'])
