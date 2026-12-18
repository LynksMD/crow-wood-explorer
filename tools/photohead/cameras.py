"""Step 4: replace the cameras with perspective ones: one focal length for the whole video (best mean reprojection), solvePnP per frame."""
import numpy as np, json, cv2
S=np.load('S.npy'); d=json.load(open('dense.json')); cams=json.load(open('cams.json'))
W,H=1080,1920
def solve(f, c):
    lm=np.array(d[c['name']]['lm'])[:468]; uv=(lm[:,:2]*[W,H]).astype(np.float64)
    K=np.array([[f,0,W/2],[0,f,H/2],[0,0,1.]])
    ok,rv,tv=cv2.solvePnP(S.astype(np.float64),uv,K,None,flags=cv2.SOLVEPNP_ITERATIVE)
    pr,_=cv2.projectPoints(S,rv,tv,K,None); e=np.sqrt(((pr[:,0]-uv)**2).sum(1).mean())
    return e,K,rv,tv
best=None
for f in range(600,4001,100):
    tot=np.mean([solve(f,c)[0] for c in cams])
    if best is None or tot<best[0]: best=(tot,f)
    if f%500==0: print(f,round(tot,3))
f0=best[1]
for f in np.arange(f0-100,f0+101,10):
    tot=np.mean([solve(f,c)[0] for c in cams])
    if tot<best[0]: best=(tot,f)
print('best f',best)
f=best[1]
for c in cams:
    e,K,rv,tv=solve(f,c); R,_=cv2.Rodrigues(rv)
    c['P']=(K@np.c_[R,tv]).tolist(); c['ep']=e; c['center']=(-R.T@tv[:,0]).tolist()
print('mean err',np.mean([c['ep'] for c in cams]).round(2),'centers', [np.round(c['center'],2).tolist() for c in cams[::12]])
json.dump(cams,open('cams.json','w'))
