#!/usr/bin/env python3
"""redeploy.py tools|conversation [--live] — push regenerated Code-node sources onto the existing workflows (no new ids)."""
import sys, json, os, mcp
HERE = os.path.dirname(os.path.abspath(__file__))
src = open(os.path.join(HERE, 'build_agent.py')).read().split("if __name__ == '__main__':")[0]
ns = {'__file__': os.path.join(HERE, 'build_agent.py')}; exec(compile(src, 'build_agent', 'exec'), ns)
ids = json.load(open(os.path.join(HERE, 'ids.json'))); live = '--live' in sys.argv; sfx = '' if live else '_staging'
if sys.argv[1] == 'tools':
    r = mcp.push_code(ids['tools' + sfx], {'Step %d' % k: ns['step_code'](k) for k in range(1, 5)})
else:
    r = mcp.push_code(ids['conversation' + sfx], {'Build Prompt': ns['BUILD_PROMPT'], 'Compose': ns['COMPOSE']}, publish=live)
print(json.dumps({k: r.get(k) for k in ('workflowId', 'appliedOperations', 'publish', '_err', '_text')}, ensure_ascii=False)[:500])
