# 用 Hough 直线检测找步道的消失点（主要用两侧路沿/栏杆底边/地砖缝这些往远处汇聚的线）
import cv2, numpy as np, sys
img = cv2.imread("nanhu_bg.png"); H, W = img.shape[:2]
g = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
e = cv2.Canny(cv2.GaussianBlur(g, (5,5), 0), 60, 160)
e[:int(H*0.47)] = 0                      # 只看地面部分（下半张）
L = cv2.HoughLinesP(e, 1, np.pi/720, 120, minLineLength=int(W*0.08), maxLineGap=12)
segs = []
for x1,y1,x2,y2 in L.reshape(-1,4):
    ang = np.degrees(np.arctan2(y2-y1, x2-x1)) % 180
    if 15 < ang < 165 and not (80 < ang < 100):   # 去掉近水平和竖直的线
        segs.append((x1,y1,x2,y2))
segs = np.array(segs, float)
# RANSAC：找被最多线段穿过的点
def line(s):
    p1 = np.array([s[0],s[1],1.]); p2 = np.array([s[2],s[3],1.]); return np.cross(p1,p2)
Ls = np.array([line(s) for s in segs]); Ls /= np.linalg.norm(Ls[:,:2], axis=1, keepdims=True)
lens = np.hypot(segs[:,2]-segs[:,0], segs[:,3]-segs[:,1])
rng = np.random.default_rng(0); best = (0,None)
for _ in range(4000):
    i,j = rng.choice(len(Ls), 2, replace=False); v = np.cross(Ls[i], Ls[j])
    if abs(v[2]) < 1e-9: continue
    v = v/v[2]
    if not (0 < v[0] < W and 0 < v[1] < H): continue
    d = np.abs(Ls @ v); inl = d < 4
    sc = lens[inl].sum()
    if sc > best[0]: best = (sc, inl)
inl = best[1]
# 最小二乘精修
A = Ls[inl]; u,s,vt = np.linalg.svd(A); vp = vt[-1]; vp = vp/vp[2]
print(f"segments={len(segs)} inliers={inl.sum()} VP=({vp[0]:.1f},{vp[1]:.1f}) image={W}x{H}")
vis = img.copy()
for s in segs[inl].astype(int):
    cv2.line(vis, (s[0],s[1]), (int(vp[0]),int(vp[1])), (0,215,255), 1)
    cv2.line(vis, (s[0],s[1]), (s[2],s[3]), (0,0,255), 3)
cv2.circle(vis, (int(vp[0]),int(vp[1])), 9, (0,0,255), -1)
cv2.line(vis, (0,int(vp[1])), (W,int(vp[1])), (255,255,255), 1)
cv2.imwrite("vp_debug.jpg", vis)
np.save("vp.npy", vp[:2])
