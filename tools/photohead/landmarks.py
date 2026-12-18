"""Step 2: MediaPipe face landmarks for every frame. Usage: landmarks.py <frames dir> <out json> (run in the work dir, models in mp/)."""
import sys, glob, json, numpy as np, mediapipe as mp
from mediapipe.tasks import python as mpt
from mediapipe.tasks.python import vision
opts = vision.FaceLandmarkerOptions(base_options=mpt.BaseOptions(model_asset_path='mp/face_landmarker.task'),
    output_face_blendshapes=True, output_facial_transformation_matrixes=True, num_faces=1)
det = vision.FaceLandmarker.create_from_options(opts)
out = {}
for f in sorted(glob.glob(sys.argv[1] + '/*.jpg')):
    img = mp.Image.create_from_file(f)
    r = det.detect(img)
    if not r.face_landmarks: out[f] = None; continue
    lm = np.array([[p.x, p.y, p.z] for p in r.face_landmarks[0]])
    M = np.array(r.facial_transformation_matrixes[0])
    # yaw/pitch from rotation
    R = M[:3,:3]/np.linalg.norm(M[:3,0])
    yaw = np.degrees(np.arctan2(R[0,2], R[2,2])); pitch = np.degrees(np.arcsin(-R[1,2]))
    bs = {c.category_name: c.score for c in r.face_blendshapes[0]}
    out[f] = dict(lm=lm.tolist(), M=M.tolist(), yaw=float(yaw), pitch=float(pitch), blink=(bs['eyeBlinkLeft']+bs['eyeBlinkRight'])/2, jaw=bs['jawOpen'])
    print(f.split('/')[-1], 'yaw %6.1f pitch %6.1f blink %.2f jaw %.2f' % (yaw, pitch, out[f]['blink'], out[f]['jaw']))
json.dump(out, open(sys.argv[2], 'w'))
