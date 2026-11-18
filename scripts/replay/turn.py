import sys, json, time, urllib.request, os
WEB=os.path.expanduser('~/repos/dad-clinic/website')
tok=json.load(open(WEB+'/.mcp.json'))['mcpServers']['n8n-mcp']['headers']['Authorization']
H={'Authorization':tok,'Content-Type':'application/json','Accept':'application/json, text/event-stream','User-Agent':'claude-code-mcp-client/1.0'}
def rpc(b):
    r=urllib.request.urlopen(urllib.request.Request(os.environ.get('N8N_MCP','https://n8n.orwa.tech/mcp-server/http'),data=json.dumps(b).encode(),headers=H),timeout=300).read().decode()
    for l in r.splitlines():
        l=l.strip()
        if l.startswith('data: '): l=l[6:]
        if l.startswith('{'): return json.loads(l)
    return {'raw':r}
def call(tool,args):
    d=rpc({"jsonrpc":"2.0","id":7,"method":"tools/call","params":{"name":tool,"arguments":args}})
    if 'error' in d: return {'_err':d['error']}
    txt=''.join(c.get('text','') for c in d['result'].get('content',[]))
    try: return json.loads(txt)
    except Exception: return {'_text':txt}
def init(): rpc({"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-03-26","capabilities":{},"clientInfo":{"name":"c","version":"0"}}})
def turn(wf, phone, text, n):
    t0=time.time()
    body={"phone":phone,"text":text,"msg_id":"replay.%s.%d.%d"%(phone,n,int(t0)),"name":"عروة","quoted_id":"","forwarded":""}
    if os.environ.get('N8N_NEW'):
        r=call('execute_workflow',{"workflowId":wf,"executionMode":"manual","triggerNodeName":"When Executed by Parent","inputs":{"webhookData":{"method":"POST","body":body}}})
        eid=r.get('executionId')
        while eid and time.time()-t0<180:
            time.sleep(1.5)
            g=call('get_workflow_execution',{"workflowId":wf,"executionId":str(eid)})
            st=(g.get('execution') or g).get('status') if isinstance(g,dict) else None
            if st and st not in ('running','new','waiting'):
                r['status']=st; break
    else:
        r=call('execute_workflow',{"workflowId":wf,"executionMode":"manual","inputs":{"type":"webhook","webhookData":{"method":"POST","body":body}}})
    return r, time.time()-t0
if __name__=='__main__':
    init()
    r,dt=turn(sys.argv[1],sys.argv[2],sys.argv[3],0)
    print(round(dt,1),'s'); print(json.dumps(r,ensure_ascii=False)[:3000])
