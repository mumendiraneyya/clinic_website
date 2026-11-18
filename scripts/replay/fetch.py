import json, subprocess, sys
def unflat(s):
    a=json.loads(s); seen={}
    def res(i):
        if i in seen: return seen[i]
        v=a[i]
        if isinstance(v,dict):
            o={}; seen[i]=o
            for k,x in v.items(): o[k]=res(int(x)) if isinstance(x,str) else x
            return o
        if isinstance(v,list):
            o=[]; seen[i]=o
            for x in v: o.append(res(int(x)) if isinstance(x,str) else x)
            return o
        return v
    return res(0)
def fetch(ids):
    q='select e.id, e.status, e.startedAt, e.stoppedAt, d.data from execution_entity e join execution_data d on d.executionId=e.id where e.id in (%s) order by e.id;'%','.join(str(int(i)) for i in ids)
    import os
    if os.environ.get('N8N_NEW'):
        cmd=['ssh','-o','ControlMaster=no','-o','ControlPath=none','-o','ConnectTimeout=30','-o','ConnectionAttempts=3','proxmox','pct exec 9125 -- sqlite3 -json /root/.n8n/database.sqlite "%s"'%q]
    else:
        cmd=['ssh','n8n.proxmox',"sqlite3 -json /root/.n8n/database.sqlite '%s'"%q]
    raw=subprocess.run(cmd,capture_output=True,text=True,check=True).stdout
    out=[]
    for r in json.loads(raw or '[]'):
        d=unflat(r['data']); rd=d['resultData'].get('runData',{})
        def j(n):
            try: return rd[n][0]['data']['main'][0][0]['json']
            except Exception: return None
        ag=j('Clinic AI Assistant') or {}
        steps=[]
        for s in ag.get('intermediateSteps') or []:
            a=s.get('action') or {}
            obs=s.get('observation')
            steps.append({'tool':a.get('tool'),'input':a.get('toolInput'),'obs':obs})
        err=d['resultData'].get('error')
        nodeerr={n:(v[0].get('error') or {}).get('message') for n,v in rd.items() if v and v[0].get('error')}
        out.append({'id':r['id'],'status':r['status'],'start':r['startedAt'],'stop':r['stoppedAt'],'text':(j('Claim & Assemble') or {}).get('assembledText'),'reply':(j('Prepare Reply') or {}).get('reply'),'intent':(j('Prepare Reply') or {}).get('intent'),'steps':steps,'error':(err or {}).get('message') if err else None,'node_errors':nodeerr,'nodes':list(rd.keys())})
    return out
if __name__=='__main__':
    for e in fetch(sys.argv[1:]):
        print(json.dumps(e,ensure_ascii=False,indent=1)[:6000])
