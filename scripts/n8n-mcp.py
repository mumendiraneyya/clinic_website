#!/usr/bin/env python3
"""mcp.py <tool> [json-args]  — call the n8n MCP server (stateless streamable HTTP); print the text content.
The bearer is read from the clinic repo's .mcp.json and never printed."""
import sys, json, urllib.request
tok = json.load(open(__import__('os').path.join(__import__('os').path.dirname(__import__('os').path.abspath(__file__)), '..', '.mcp.json')))['mcpServers']['n8n-mcp']['headers']['Authorization']
URL = 'https://n8n.orwa.tech/mcp-server/http'
H = {'Authorization': tok, 'Content-Type': 'application/json', 'Accept': 'application/json, text/event-stream', 'User-Agent': 'claude-code-mcp-client/1.0'}
def rpc(body):
    req = urllib.request.Request(URL, data=json.dumps(body).encode(), headers=H, method='POST')
    with urllib.request.urlopen(req, timeout=240) as r:
        raw = r.read().decode()
    for line in raw.splitlines():
        line = line.strip()
        if line.startswith('data: '): line = line[6:]
        if line.startswith('{'):
            return json.loads(line)
    return {'raw': raw}
rpc({"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-03-26","capabilities":{},"clientInfo":{"name":"claude-py","version":"0"}}})
if len(sys.argv) > 3 and sys.argv[3] == '--file':   # args from a file (large SDK code)
    args = json.load(open(sys.argv[2]))
else:
    args = json.loads(sys.argv[2]) if len(sys.argv) > 2 else {}
d = rpc({"jsonrpc":"2.0","id":7,"method":"tools/call","params":{"name":sys.argv[1],"arguments":args}})
if 'error' in d: print('MCP ERROR:', json.dumps(d['error'])[:3000]); sys.exit(1)
res = d.get('result', {})
if res.get('isError'): print('TOOL ERROR:')
for c in res.get('content', []):
    print(c['text'] if c.get('type') == 'text' else json.dumps(c)[:3000])
