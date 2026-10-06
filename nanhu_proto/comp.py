# 把透明背景的渲染结果（含 shadow catcher 影子）按 alpha 叠回原画
import cv2, numpy as np, sys, glob, os
bg = cv2.imread("nanhu_bg.png").astype(np.float32)/255
def comp(fg_path, out_path):
    fg = cv2.imread(fg_path, cv2.IMREAD_UNCHANGED).astype(np.float32)/255
    a = fg[...,3:4]; rgb = fg[...,:3]              # Cycles 输出是预乘 alpha
    out = rgb + bg*(1-a)
    cv2.imwrite(out_path, np.clip(out*255,0,255).astype(np.uint8))
src, dst = sys.argv[1], sys.argv[2]; os.makedirs(dst, exist_ok=True)
for p in sorted(glob.glob(os.path.join(src, "*.png"))):
    comp(p, os.path.join(dst, os.path.basename(p)))
