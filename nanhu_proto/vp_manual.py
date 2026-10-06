import cv2, numpy as np
img = cv2.imread("nanhu_bg.png")
# 手描的往远处汇聚的线（像素坐标，两点一条）
lines = {
 "左路沿":   [(300,936),(783,505)],
 "右路沿":   [(1560,936),(1052,565)],
 "左栏杆扶手": [(105,722),(800,470)],
 "右灌木路缘": [(1660,905),(1010,520)],
}
def L(p,q): return np.cross([*p,1.],[*q,1.])
A = np.array([L(*v) for v in lines.values()]); A /= np.linalg.norm(A[:,:2],axis=1,keepdims=True)
_,_,vt = np.linalg.svd(A); vp = vt[-1]/vt[-1][2]
print("VP", vp[:2].round(1), "residual px", np.abs(A@vp).round(1))
vis = img.copy()
for (p,q) in lines.values():
    cv2.line(vis,p,(int(vp[0]),int(vp[1])),(0,255,255),2); cv2.line(vis,p,q,(0,0,255),3)
cv2.circle(vis,(int(vp[0]),int(vp[1])),8,(0,0,255),-1)
cv2.imwrite("vp_manual.jpg", vis[300:941, 200:1672])
np.save("vp.npy", vp[:2])
