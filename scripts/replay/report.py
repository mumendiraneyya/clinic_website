import json, sys
sys.path.insert(0,'.')
import fetch as F
rec={t['id']:t for t in json.load(open('../exec/turns.json'))}
res={}
for tag in ['haiku','sonnet']:
    log=json.load(open('run-%s.json'%tag))
    ex={e['id']:e for e in F.fetch([l['exec'] for l in log if l['exec']])}
    for l in log: l['x']=ex.get(int(l['exec'])) if l['exec'] else None
    res[tag]=log
json.dump(res,open('results.json','w'),ensure_ascii=False,indent=1)
def steps(x):
    out=[]
    for s in (x or {}).get('steps',[]):
        o=s['obs']
        try:
            oj=json.loads(o) if isinstance(o,str) else o
            if isinstance(oj,list): oj=oj[0]
            short={k:oj.get(k) for k in ['ok','error','needs_hint','uid','count','when_ar'] if oj.get(k) is not None}
            if oj.get('pick'):
                short['pick']={k:oj['pick'].get(k) for k in ['found','label_ar','t','relative'] if k in oj['pick']}
                if oj['pick'].get('nearest'): short['nearest']=[(n.get('label_ar','')+' '+n.get('t','')) if isinstance(n,dict) else n for n in oj['pick']['nearest']][:4]
            if oj.get('bookings'): short['bookings']=[b.get('when_ar')+' '+b.get('starts_in_ar','') for b in oj['bookings']]
        except Exception as e: short=str(o)[:120]
        out.append('%s(%s) → %s'%(s['tool'],json.dumps(s['input'],ensure_ascii=False),json.dumps(short,ensure_ascii=False)))
    return out
with open('transcript.md','w') as f:
    for i,l in enumerate(res['haiku']):
        s=res['sonnet'][i]
        f.write('\n### %d [%s] USER: %s\n'%(i,l['label'],l['text']))
        if l['rec_id']:
            r=rec[l['rec_id']]['rep']
            f.write('RECORDED (%s): %s\n'%(l['rec_id'], (r.get('reply') or r.get('reply_text') or json.dumps(r.get('payload'),ensure_ascii=False) or '')[:400]))
        for tag,row in [('HAIKU',l),('SONNET',s)]:
            x=row['x'] or {}
            f.write('%s [%s, %ss]: %s\n'%(tag,x.get('intent'),row['dt'],x.get('reply') or ('ERROR '+str(x.get('error') or row['err']))))
            for st in steps(x): f.write('    · %s\n'%st)
# stats
for tag in res:
    L=[l for l in res[tag] if l['label']!='setup']
    tools=sum(len((l['x'] or {}).get('steps',[])) for l in L)
    dts=sorted(l['dt'] for l in L)
    books=[(i,st) for i,l in enumerate(res[tag]) for st in steps(l['x']) if st.startswith('clinic_book')]
    print(tag,'turns',len(L),'tool calls',tools,'median s',dts[len(dts)//2],'max s',dts[-1],'errors',sum(1 for l in L if l['status']!='success'))
    for b in books: print('   book@%d %s'%b)
