import bpy, math
from mathutils import Vector, Quaternion, Matrix
sc = bpy.context.scene
ico = bpy.data.objects.get("Icosphere")
if ico: ico.hide_render = True; ico.hide_viewport = True
arm = next(o for o in bpy.data.objects if o.type == "ARMATURE")
pb = arm.pose.bones; bones = arm.data.bones
for b in pb: b.rotation_mode = "QUATERNION"

def headw(n): return bones[n].head_local.copy()
L_thigh = (headw("shin.L") - headw("thigh.L")).length
L_shin  = (headw("foot.L") - headw("shin.L")).length
L = L_thigh + L_shin
hip_rest = headw("hips")
print("leg L=%.3f (thigh %.3f shin %.3f) hips z=%.3f foot z=%.3f" % (L, L_thigh, L_shin, hip_rest.z, headw("foot.L").z))

# ---- 参数
X_PATH = 0.17          # 步道中线（相机反推得到）
Y0, Y1 = 13.0, 3.6     # 从远处走向镜头
A = math.radians(22)   # 大腿前后摆幅
T = 1.10               # 一个步态周期（两步），秒
FPS = sc.render.fps
omega = 2*math.pi/T
speed = L*A*omega*2/math.pi
dur = (Y0-Y1)/speed
N = int(round(dur*FPS)) + 1
print("speed %.2f m/s  duration %.2f s  frames %d  step %.2f m" % (speed, dur, N, 2*L*math.sin(A)))

def Rx(d): return Quaternion((1,0,0), math.radians(d))
def Ry(d): return Quaternion((0,1,0), math.radians(d))
def Rz(d): return Quaternion((0,0,1), math.radians(d))
# 角色面朝 -Y：绕 +X 正转会把朝下的腿转向 +Y（往后），所以"往前转"= 绕 X 负转
def fwd(d): return Rx(-d)
B = {n: bones[n].matrix_local.to_quaternion() for n in pb.keys()}
def set_world_deltas(D):
    """D: 骨骼名 -> 相对 T-pose 的世界空间旋转。未指定的骨骼跟随父骨骼。"""
    eff = {}
    for b in bones:   # 父在前
        n = b.name; parent = b.parent.name if b.parent else None
        dp = eff.get(parent, Quaternion()) if parent else Quaternion()
        d = D.get(n, dp); eff[n] = d
        pb[n].rotation_quaternion = B[n].inverted() @ dp.inverted() @ d @ B[n]

sc.frame_start, sc.frame_end = 1, N
arm.animation_data_clear()
for o in list(pb):
    o.rotation_quaternion = Quaternion(); o.location = (0,0,0)
for i in range(N):
    t = i / FPS; ph = omega*t
    fL = A*math.sin(ph); fR = -fL                          # 大腿角（弧度，前为正）
    def knee(ph_leg):                                       # 摆动期屈膝，支撑期微屈
        c = math.cos(ph_leg); return 6 + (55*c**1.3 if c > 0 else 4*(-c))
    kL, kR = knee(ph), knee(ph+math.pi)
    stance_f = fL if math.cos(ph) < 0 else fR               # 往后蹬的那条腿是支撑腿
    stance_k = math.radians(kL if math.cos(ph) < 0 else kR)
    # 髋高：让支撑脚刚好踩在地上（大腿+小腿两段投影）
    hip_drop = (L_thigh + L_shin) - (L_thigh*math.cos(stance_f) + L_shin*math.cos(stance_f - stance_k))
    sway = 3.0*math.sin(ph)
    D = {
      "hips":  Rz(sway) @ fwd(2),
      "spine": Rz(-sway*0.6) @ fwd(3),
      "neck":  Rz(-sway*0.3),
      "head 1": fwd(-3),
      "thigh.L": fwd(math.degrees(fL)), "shin.L": fwd(math.degrees(fL) - kL), "foot.L": fwd(0),
      "thigh.R": fwd(math.degrees(fR)), "shin.R": fwd(math.degrees(fR) - kR), "foot.R": fwd(0),
    }
    # 手臂：先从 T-pose 放下来，再和同侧腿反向摆（左臂随右腿）
    s = 16*math.sin(ph)
    D["upper_arm.L"] = fwd(-s) @ Ry(72);  D["forearm.L"] = fwd(-s + 18) @ Ry(72)
    D["upper_arm.R"] = fwd(s)  @ Ry(-72); D["forearm.R"] = fwd(s + 18)  @ Ry(-72)
    set_world_deltas(D)
    # 根运动：沿步道朝镜头走
    y = Y0 - speed*t
    arm.location = (X_PATH, y, -hip_drop)
    arm.keyframe_insert("location", frame=i+1)
    for n in D: pb[n].keyframe_insert("rotation_quaternion", frame=i+1)
print("keyed frames:", N)
sc.frame_set(1)
