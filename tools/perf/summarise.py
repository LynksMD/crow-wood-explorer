import json, glob, statistics as st, sys, os
d = sys.argv[1]
rows = {}
for f in sorted(glob.glob(os.path.join(d, 'bench-*.json'))):
    j = json.load(open(f)); build = j['label'].split('-rep')[0]
    rows.setdefault((j['quality'], build), []).append(j)
def agg(runs, view, key):
    vals = [v[key] for r in runs for v in r['views'] if v['name'] == view and key in v]
    return st.mean(vals) if vals else None
views = ['spawn-apron', 'park-centre-looking-west', 'skate-area', 'street-barnes-rd']
out = {}
for q in ['high', 'medium', 'low']:
    for b in ['base', 'opt']:
        runs = rows.get((q, b), [])
        if not runs: continue
        static_fps = st.mean([agg(runs, v, 'fps') for v in views])
        static_low = st.mean([agg(runs, v, 'low1Fps') for v in views])
        static_p95 = st.mean([agg(runs, v, 'p95Ms') for v in views])
        arrival = max(v['arrivalMaxMs'] for r in runs for v in r['views'] if 'arrivalMaxMs' in v)
        w = lambda k: agg(runs, 'walking-route', k)
        load = st.mean([r['load']['menuReadyMs'] for r in runs])
        out[(q, b)] = dict(n=len(runs), static_fps=static_fps, static_low1=static_low, static_p95=static_p95, arrival_max=arrival,
            walk_fps=w('fps'), walk_low1=w('low1Fps'), walk_p95=w('p95Ms'), walk_max=w('maxMs'), walk_over50=w('over50'), walk_longtasks=w('longTasks'),
            gc=w('gcChurnMBps'), heap_peak=w('heapPeakMB'), load_ms=load,
            per_view={v: (agg(runs, v, 'fps'), agg(runs, v, 'low1Fps')) for v in views},
            fps_runs=[round(st.mean([vv['fps'] for vv in r['views'] if vv['name'] in views]), 1) for r in runs],
            mem=runs[-1].get('memory'))
for (q, b), r in out.items():
    print(q, b, json.dumps({k: (round(v, 1) if isinstance(v, float) else v) for k, v in r.items() if k != 'per_view'}))
json.dump({f'{q}-{b}': r for (q, b), r in out.items()}, open(os.path.join(d, 'summary.json'), 'w'), indent=1, default=str)
