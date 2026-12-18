"""Write head.json (mesh parts in head coords, per-corner UVs with v up) next to head.jpg / strands.png."""
import numpy as np, json, sys, os
import geom, hairmodel, texture
out = sys.argv[1]
S = np.load('S.npy')
parts = [texture.oriented(p) for p in geom.build(S, hairmodel.hair_cfg(S))]
J = {'units': 'metres', 'axes': '+X his right, +Y up, -Z front', 'textures': {'atlas': 'head.jpg', 'strands': 'strands.png'}, 'parts': []}
for p in parts:
    J['parts'].append({'name': p.name, 'tex': p.tex, 'verts': np.round(p.V, 5).tolist(), 'faces': p.F.tolist(),
                       'uvs': np.round(p.CUV, 5).tolist()})
allv = np.vstack([p.V for p in parts])
J['chin'] = np.round(S[152], 5).tolist()
J['top'] = round(float(allv[:, 1].max()), 5)
json.dump(J, open(os.path.join(out, 'head.json'), 'w'), separators=(',', ':'))
print('parts', [(p.name, len(p.V), len(p.F)) for p in parts], 'tris', sum(len(p.F) for p in parts), 'top', J['top'])
