"""Step 3: average the sharp, open-eyed, near-frontal frames into one 3D face (S.npy), per-frame affine/DLT cameras (cams.json)
and selfie-segmentation masks (masks/*.npy: 0 bg, 1 hair, 2 body skin, 3 face skin, 4 clothes, 5 other)."""
import numpy as np, json, cv2, mediapipe as mp
from mediapipe.tasks import python as mpt
from mediapipe.tasks.python import vision
L=open('mp/canonical_face_model.obj').read().split('\n')
CV=np.array([list(map(float,l.split()[1:])) for l in L if l.startswith('v ')])
CAN=np.stack([-CV[:,0],CV[:,1],-CV[:,2]],1)/100.0  # head coords, metres
d=json.load(open('dense.json'))
W,H=1080,1920
def lap(img): return cv2.Laplacian(cv2.cvtColor(img,cv2.COLOR_BGR2GRAY),cv2.CV_64F).var()
frames=[]
for k,v in d.items():
    if v is None: continue
    if abs(v['yaw'])>40 or v['blink']>0.25: continue
    lm=np.array(v['lm'])[:468]
    img=cv2.imread(k)
    # sharpness on face box
    x0,y0=(lm[:,:2].min(0)*[W,H]).astype(int); x1,y1=(lm[:,:2].max(0)*[W,H]).astype(int)
    sh=lap(img[y0:y1,x0:x1])
    frames.append(dict(name=k,lm=lm,yaw=v['yaw'],pitch=v['pitch'],sharp=sh))
print(len(frames),'frames; sharpness', ' '.join('%s:%.0f'%(f['name'][-7:-4],f['sharp']) for f in frames))
def to_cam(lm):  # pixel-ish 3D: u right, v down, d away
    return np.stack([lm[:,0]*W, lm[:,1]*H, lm[:,2]*W],1)
def procrustes(A,B):  # find s,R,t minimizing |s R A + t - B|
    ma,mb=A.mean(0),B.mean(0); A0,B0=A-ma,B-mb
    U,S,Vt=np.linalg.svd(A0.T@B0); D=np.eye(3); D[2,2]=np.sign(np.linalg.det(U@Vt))
    R=(U@D@Vt).T; s=(S*np.diag(D)).sum()/(A0**2).sum()
    return s,R,mb-s*R@ma
# camera coords -> head-ish: X=-u, Y=-v, Z=d  (proper rotation)
shapes=[]
for f in frames:
    P=to_cam(f['lm']); P=np.stack([-P[:,0],-P[:,1],P[:,2]],1)
    s,R,t=procrustes(P,CAN); f['al']=(s*(R@P.T)).T+t
    f['res']=np.sqrt(((f['al']-CAN)**2).sum(1).mean())
# robust mean, weighted by sharpness & frontal-ness, iterate alignment to the mean
w=np.array([f['sharp'] for f in frames]); w=w/w.max()
S=CAN.copy()
for it in range(4):
    acc=np.zeros_like(S); ws=0
    for f,wi in zip(frames,w):
        s,R,t=procrustes(f['al'],S); al=(s*(R@f['al'].T)).T+t; f['al']=al
        acc+=wi*al; ws+=wi
    S=acc/ws
    # keep metric size of canonical (RMS about centroid) — rescaled later by real measures
    S=(S-S.mean(0))*np.sqrt(((CAN-CAN.mean(0))**2).sum(1).mean()/((S-S.mean(0))**2).sum(1).mean())+CAN.mean(0)
# symmetry check
print('face width 234-454 %.3f  canonical %.3f'%(np.linalg.norm(S[234]-S[454]),np.linalg.norm(CAN[234]-CAN[454])))
print('nose tip z %.3f eye z %.3f chin y %.3f brow y %.3f'%(S[1,2],S[33,2],S[152,1],S[9,1]))
print('nose len (168->2) %.3f can %.3f; mouth width %.3f can %.3f; eye dist %.3f can %.3f'%(
  np.linalg.norm(S[168]-S[2]),np.linalg.norm(CAN[168]-CAN[2]),np.linalg.norm(S[61]-S[291]),np.linalg.norm(CAN[61]-CAN[291]),np.linalg.norm(S[33]-S[263]),np.linalg.norm(CAN[33]-CAN[263])))
np.save('S.npy',S)
# per-frame cameras: affine 2x4 and DLT 3x4 from S -> pixels
out=[]
for f in frames:
    uv=f['lm'][:,:2]*[W,H]
    X=np.c_[S,np.ones(len(S))]
    A,_,_,_=np.linalg.lstsq(X,uv,rcond=None); ea=np.sqrt(((X@A-uv)**2).sum(1).mean())
    # DLT
    rows=[]
    for (x,y,z,_),(u,v) in zip(X,uv):
        rows.append([x,y,z,1,0,0,0,0,-u*x,-u*y,-u*z,-u]); rows.append([0,0,0,0,x,y,z,1,-v*x,-v*y,-v*z,-v])
    _,_,Vt=np.linalg.svd(np.array(rows)); Pm=Vt[-1].reshape(3,4)
    pr=X@Pm.T; pr=pr[:,:2]/pr[:,2:]; ep=np.sqrt(((pr-uv)**2).sum(1).mean())
    f['A']=A.T; f['P']=Pm; f['ea']=ea; f['ep']=ep
    out.append(dict(name=f['name'],yaw=f['yaw'],pitch=f['pitch'],sharp=f['sharp'],A=A.T.tolist(),P=Pm.tolist(),ea=ea,ep=ep))
print('reproj px: affine', np.mean([f['ea'] for f in frames]).round(2), ' dlt', np.mean([f['ep'] for f in frames]).round(2))
json.dump(out,open('cams.json','w'))
# segmentation (multiclass: 0 bg 1 hair 2 body-skin 3 face-skin 4 clothes 5 others)
seg=vision.ImageSegmenter.create_from_options(vision.ImageSegmenterOptions(base_options=mpt.BaseOptions(model_asset_path='mp/selfie_multiclass.tflite'),output_confidence_masks=True,output_category_mask=False))
import os; os.makedirs('masks',exist_ok=True)
for f in frames:
    r=seg.segment(mp.Image.create_from_file(f['name']))
    cm=np.stack([m.numpy_view() for m in r.confidence_masks],-1)
    np.save('masks/'+os.path.basename(f['name'])[:-4]+'.npy',cm.astype(np.float16))
print('masks', cm.shape)
