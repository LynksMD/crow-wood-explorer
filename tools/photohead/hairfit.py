"""Step 6: fill in the unseen hairline (the back), shape it (fringe to the brows, over the tops of the ears),
then fit the hair shell thickness to the silhouettes -> hairfit.npz. The fringe/ear tweaks are per person: edit them for someone else."""
import numpy as np, json
import geom, fit
from scipy.ndimage import gaussian_filter1d, gaussian_filter
S=np.load('S.npy'); views=fit.load_views(step=1)
line=np.load('line_raw.npy'); n=len(line)
az=np.degrees(np.arange(n)*2*np.pi/n); az=np.where(az>180,az-360,az)
# fill the unobserved back: blend from the last observed value to a nape at -40 deg at 180
obs=~np.isnan(line)
lo=line.copy()
for k in np.where(~obs)[0]:
    a=abs(az[k])
    # nearest observed on the same side
    side=np.sign(az[k]) if az[k]!=0 else 1
    cand=[j for j in np.where(obs)[0] if np.sign(az[j])==side]
    j=max(cand,key=lambda j:abs(az[j])); a0=abs(az[j]); e0=line[j]
    t=(a-a0)/(180-a0)
    lo[k]=e0+(np.radians(-60)-e0)*geom.smooth(t)
# behind the ears the hair comes down the back of the head to the nape (it doesn't stop at the widest point)
A_=np.abs(az)
nape=np.interp(A_,[95,115,140,180],[0,-30,-44,-50])  # (the nape: on the neck-wrapped skull, ~3 cm above the collar)
lo=np.where(A_>95,np.where(obs,np.minimum(lo,np.radians(nape)),np.radians(nape)),lo)
line=gaussian_filter1d(lo,1.5,mode='wrap')
# hair over the tops of the ears (his photos), and a ragged fringe rather than a ruler-straight one
A=np.abs(az)
line+=np.radians(-6)*geom.smooth((A-50)/15)*geom.smooth((135-A)/15)
line+=np.radians(-2)*geom.smooth((70-A)/25)  # the fringe comes down to his brows
rng=np.random.default_rng(4)
line+=np.radians(3.0)*gaussian_filter1d(rng.standard_normal(n),1.6,mode='wrap')*2.2*geom.smooth((75-A)/20)
print('line', ' '.join('%d:%.0f'%(a,np.degrees(e)) for a,e in zip(az[::4],line[::4])))
dirs,meta=geom.hair_dirs(line)
base=fit.base_radius(S,dirs)
off=fit.fit_hull(dirs,base,views,maxoff=0.06)
np.savez('hairfit.npz',line=line,off=off)
