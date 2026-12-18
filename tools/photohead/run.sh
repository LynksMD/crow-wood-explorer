#!/bin/sh
# Photo head from a selfie video: see docs/characters.md, "Photo heads".
# Usage: tools/photohead/run.sh <character id> <video> <work dir> [first step, 1-9]
#   The work dir holds the frames, masks and intermediates (keep it out of the repo) and needs:
#     mp/face_landmarker.task, mp/selfie_multiclass.tflite, mp/canonical_face_model.obj, venv/ (or set PY).
#   Settings come from assets/characters/<id>/photohead/pipeline.json; outputs go next to it
#   (head.json, head.jpg, strands.png). Then build the character: npm run characters -- <id>
set -e
ID=$1; VIDEO=$2; WORK=$3; FROM=${4:-1}
[ -n "$ID" ] && [ -n "$WORK" ] || { echo "usage: $0 <id> <video> <work dir> [first step]"; exit 1; }
HERE=$(cd "$(dirname "$0")" && pwd)
OUT=$(cd "$HERE/../.." && pwd)/assets/characters/$ID/photohead
PY=${PY:-$WORK/venv/bin/python}
cfg() { "$PY" -c "import json,sys; v=json.load(open('$OUT/pipeline.json')).get('$1'); print(json.dumps(v) if isinstance(v,(dict,list)) else v)"; }
export PYTHONPATH="$HERE"
cd "$WORK"
step() { [ "$FROM" -le "$1" ]; }
step 1 && { mkdir -p dense; swift "$HERE/frames.swift" "$VIDEO" dense "$(cfg frames)"; }   # evenly spaced frames
step 2 && "$PY" "$HERE/landmarks.py" dense dense.json                                     # face landmarks per frame
step 3 && "$PY" "$HERE/shape.py"                                                          # 3D face, cameras, masks
step 4 && "$PY" "$HERE/cameras.py"                                                        # perspective cameras
step 5 && "$PY" "$HERE/hairline.py"                                                       # raw hairline
step 6 && "$PY" "$HERE/hairfit.py"                                                        # hairline + hair shell fit
step 7 && BEST=$(cfg best) "$PY" "$HERE/texture.py"                                       # project frames into the atlas
step 8 && { "$PY" "$HERE/finalize.py" "$(cfg finalize)"; "$PY" "$HERE/strands.py" "$(cfg strands)"; }
step 9 && { "$PY" "$HERE/export.py" "$OUT"; cp head.jpg strands.png "$OUT/"; }
echo "photo head written to $OUT"
