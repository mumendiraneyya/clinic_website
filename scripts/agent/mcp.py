"""mcp.py — minimal client for the n8n MCP server (n8n 2.48+): call(tool, args), execute a webhook-triggered workflow and wait."""
import json, os, sys, time, urllib.request
WEB = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
URL = os.environ.get('N8N_MCP', 'https://n8n.orwa.tech/mcp-server/http')
_tok = json.load(open(os.path.join(WEB, '.mcp.json')))['mcpServers']['n8n-mcp']['headers']['Authorization']
H = {'Authorization': _tok, 'Content-Type': 'application/json', 'Accept': 'application/json, text/event-stream', 'User-Agent': 'claude-code-mcp-client/1.0'}
def rpc(b):
    r = urllib.request.urlopen(urllib.request.Request(URL, data=json.dumps(b).encode(), headers=H), timeout=300).read().decode()
    for l in r.splitlines():
        l = l.strip()
        if l.startswith('data: '): l = l[6:]
        if l.startswith('{'): return json.loads(l)
    return {'raw': r}
_init = False
def call(tool, args):
    global _init
    if not _init:
        rpc({"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {"protocolVersion": "2025-03-26", "capabilities": {}, "clientInfo": {"name": "clinic-agent", "version": "0"}}}); _init = True
    d = rpc({"jsonrpc": "2.0", "id": 7, "method": "tools/call", "params": {"name": tool, "arguments": args}})
    if 'error' in d: return {'_err': d['error']}
    txt = ''.join(c.get('text', '') for c in d['result'].get('content', []))
    try: return json.loads(txt)
    except Exception: return {'_text': txt}
def run_webhook(wf, trigger, body, include=None, timeout=240):
    """Execute a webhook-triggered workflow manually and wait; returns (execution status dict, seconds)."""
    t0 = time.time()
    r = call('execute_workflow', {"workflowId": wf, "executionMode": "manual", "triggerNodeName": trigger, "inputs": {"webhookData": {"method": "POST", "body": body}}})
    eid = r.get('executionId'); g = r
    while eid and time.time() - t0 < timeout:
        time.sleep(1.5)
        args = {"workflowId": wf, "executionId": str(eid)}
        if include: args.update({"includeData": True, "nodeNames": include})
        g = call('get_workflow_execution', args)
        st = (g.get('execution') or {}).get('status')
        if st and st not in ('running', 'new', 'waiting'): break
    g['executionId'] = eid
    return g, time.time() - t0
def deploy(path, publish=False, project='EEkAWaSS5y3K8o82'):
    code = open(path).read()
    v = call('validate_workflow', {'code': code})
    if not v.get('valid'): return {'invalid': v}
    r = call('create_workflow_from_code', {'code': code, 'projectId': project, 'versionName': 'A3 agent build'})
    if publish and r.get('workflowId'): r['publish'] = call('publish_workflow', {'workflowId': r['workflowId']})
    return r
def push_code(wf, codes, publish=True):
    """Replace the jsCode of named Code nodes in an existing workflow (n8n 2.48: update by operations), then publish."""
    ops = [{"type": "setNodeParameter", "nodeName": n, "path": "/jsCode", "value": c} for n, c in codes.items()]
    r = call('update_workflow', {'workflowId': wf, 'operations': ops})
    if publish and not r.get('_err') and not r.get('_text'): r['publish'] = call('publish_workflow', {'workflowId': wf})
    return r
if __name__ == '__main__':
    print(json.dumps(call(sys.argv[1], json.loads(sys.argv[2]) if len(sys.argv) > 2 else {}), ensure_ascii=False, indent=1)[:6000])
