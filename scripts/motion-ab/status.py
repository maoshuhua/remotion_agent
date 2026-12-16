from pathlib import Path
import json
root=Path('workspace/native-ab')
for p in sorted(root.glob('?[AB]/events.jsonl')):
 e=[json.loads(l) for l in p.read_text().splitlines()]
 print(p.parent.name,len(e),e[-1]['at'][11:19],','.join(a.get('action',a['tool']) for a in e if 'tool'in a)[-70:],sum(bool(a.get('error')) for a in e),e[-1].get('reason',''),len(list(p.parent.glob('workspace/**/*.mp4'))))
