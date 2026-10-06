#!/bin/bash
# 合成全部帧并编码成 mp4
set -e
cd "$(dirname "$0")"
uv run -q --with opencv-python-headless --with numpy python - <<'PY'
import cv2, numpy as np, glob, os
os.makedirs("comp", exist_ok=True)
fs = sorted(glob.glob("frames/f_*.png")); first = cv2.imread(fs[0], cv2.IMREAD_UNCHANGED)
bg = cv2.resize(cv2.imread("nanhu_bg.png"), (first.shape[1], first.shape[0]), interpolation=cv2.INTER_AREA).astype(np.float32)/255
for p in fs:
    fg = cv2.imread(p, cv2.IMREAD_UNCHANGED).astype(np.float32)/255
    a = fg[..., 3:4]; out = fg[..., :3] + bg*(1-a)
    cv2.imwrite(os.path.join("comp", os.path.basename(p)), np.clip(out*255, 0, 255).astype(np.uint8))
print("composited", len(fs))
PY
ffmpeg -v error -y -framerate 24 -i comp/f_%04d.png -vf "scale=trunc(iw/2)*2:trunc(ih/2)*2" -c:v libx264 -pix_fmt yuv420p -crf 18 nanhu_walk.mp4
ls -la nanhu_walk.mp4
