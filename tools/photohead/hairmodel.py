"""The hair shell: fitted thickness, capped and smoothed (flat at the back, one smooth dome on top), lying close at the back
and curving in under the skull to the nape on the neck. Used by texture.py and export.py."""
import numpy as np, geom, fit
from scipy.ndimage import gaussian_filter
def hair_cfg(S):
    z=np.load('hairfit.npz'); line,off=z['line'],z['off']
    dirs,meta=geom.hair_dirs(line)
    base=fit.base_radius(S,dirs)
    th=np.array([m[2] for m in meta]); t=np.array([m[4] for m in meta])
    a=np.abs((th+np.pi)%(2*np.pi)-np.pi)
    front=geom.smooth(1-a/np.radians(55))
    back=geom.smooth((a-np.radians(65))/np.radians(45))
    cap=0.034*(1-front)+front*(0.012+0.014*t)
    cap=cap*(1-back)+back*(0.005+0.004*np.sin(np.pi*t))  # the back hugs the skull
    cap=cap*(1-(1-front)*(1-(0.15+0.85*geom.smooth(t/(0.35+0.2*back)))))  # and the lower edge tucks in instead of standing off
    th_=np.minimum(off,cap)
    G=th_.reshape(geom.SEG+1,geom.ROWS+1)
    G[:geom.SEG]=gaussian_filter(G[:geom.SEG],(2.5,1.5),mode=('wrap','nearest'))
    # the top is one smooth dome: rows high on the head pull towards their own average (no dip or wave across the middle)
    tt=np.arange(geom.ROWS+1)/geom.ROWS; wtop=geom.smooth((tt-0.35)/0.4)
    G[:geom.SEG]=G[:geom.SEG]*(1-wtop)+G[:geom.SEG].mean(0,keepdims=True)*wtop
    G[geom.SEG]=G[0]
    side=geom.smooth(1-np.abs(np.abs(a)-np.radians(80))/np.radians(45))
    th_=np.maximum(G.ravel(),0.004+0.012*side*(1-t)*(1-back))
    # clumps: a lumpy, uneven outer surface instead of a smooth bowl
    rng=np.random.default_rng(11)
    lump=np.zeros_like(th_)
    for _ in range(9):
        fa,ft=rng.integers(3,9),rng.uniform(1.5,4.5); pa,pt=rng.uniform(0,2*np.pi,2)
        lump+=np.sin(fa*th+pa)*np.sin(ft*np.pi*t+pt)
    th_=th_+0.0012*lump/3*(1-geom.smooth((t-0.3)/0.4))  # only a little unevenness, low down
    i=np.array([m[1] for m in meta])
    th_=np.where(i==0,-0.003,np.where(i==1,th_*0.75,th_))
    # at the back the hair falls from the crown to the nape instead of following the hollow under the skull
    R=(base+th_).reshape(geom.SEG+1,geom.ROWS+1); D=dirs.reshape(geom.SEG+1,geom.ROWS+1,3)
    bk=back.reshape(geom.SEG+1,geom.ROWS+1)[:,0]
    for j in range(geom.SEG+1):
        if bk[j]<0.05: continue
        hz=lambda i:R[j,i]*np.hypot(D[j,i,0],D[j,i,2]); yy=lambda i:R[j,i]*D[j,i,1]
        for i in range(geom.ROWS-1,0,-1):
            need=hz(i+1)-1.4*(yy(i+1)-yy(i))
            h=np.hypot(D[j,i,0],D[j,i,2])
            if h>1e-3 and hz(i)<need:
                R[j,i]+=bk[j]*(need/h-R[j,i])*(0.5 if i==1 else 1.0)
    # below the bulge of the skull the hair curves in to the nape on the neck (no bowl ledge underneath)
    P=geom.C+D*R[...,None]
    K=4; yN=-0.05; NB=geom.NECK_B-0.003; NA=geom.NECK_A-0.003
    for j in range(geom.SEG+1):
        w=bk[j]
        if w<0.01: continue
        p4=P[j,K]; h4=np.hypot(p4[0],p4[2]-geom.C[2]); ux,uz=p4[0]/max(h4,1e-6),(p4[2]-geom.C[2])/max(h4,1e-6)
        hN=1/np.sqrt((ux/NA)**2+(uz/NB)**2)
        # cubic Bezier in (h, y): leaves the bulge falling straight down, meets the neck sloping in
        c0=np.array([h4,p4[1]]); c3=np.array([hN,yN]); L=p4[1]-yN
        c1=c0+np.array([0,-0.45*L]); c2=c3+np.array([0.35*L,0.35*L])
        for i in range(K):
            s=1-i/K; q=(1-s)**3*c0+3*(1-s)**2*s*c1+3*(1-s)*s**2*c2+s**3*c3
            new=np.array([ux*q[0],q[1],geom.C[2]+uz*q[0]])
            P[j,i]=P[j,i]*(1-w)+new*w
    V=P-geom.C; R=np.linalg.norm(V,axis=-1); D=V/R[...,None]
    dirs=D.reshape(-1,3); base=fit.base_radius(S,dirs)
    th_=R.ravel()-base
    return dict(dirs=dirs,meta=meta,base=base,thick=th_)
