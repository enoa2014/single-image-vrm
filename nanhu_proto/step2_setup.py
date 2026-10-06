import bpy, math, mathutils, os
from mathutils import Vector, Euler
W = r"__DIR__"
sc = bpy.context.scene
IMG_W, IMG_H = 1672, 941
VP = (870.0, 436.4)            # 消失点（像素）
F_MM, SENSOR = 35.0, 36.0      # 视频同款假设：35mm 镜头
CAM_H = 1.5                    # 相机高度（m），用栏杆高度验算过
fpx = IMG_W * F_MM / SENSOR
cx, cy = IMG_W/2, IMG_H/2
pitch_down = math.atan2(cy - VP[1], fpx)     # 消失点在中心上方 → 相机低头
yaw_left  = math.atan2(VP[0] - cx, fpx)      # 消失点在中心右边 → 相机朝左偏
print("pitch_down %.2f°  yaw_left %.2f°  hfov %.1f°" % (math.degrees(pitch_down), math.degrees(yaw_left), math.degrees(2*math.atan(SENSOR/2/F_MM))))

# 相机：世界 +Y 就是步道方向
cam_data = bpy.data.cameras.new("MatchCam"); cam = bpy.data.objects.new("MatchCam", cam_data)
sc.collection.objects.link(cam); sc.camera = cam
cam_data.lens = F_MM; cam_data.sensor_width = SENSOR; cam_data.sensor_fit = "HORIZONTAL"
cam.location = (0, 0, CAM_H)
cam.rotation_euler = Euler((math.radians(90) - pitch_down, 0, yaw_left), "XYZ")
sc.render.resolution_x, sc.render.resolution_y, sc.render.resolution_percentage = IMG_W, IMG_H, 100

# 背景图只在视图里当相机背景用（渲染时透明，后期叠回原画）
img = bpy.data.images.load(os.path.join(W, "nanhu_bg.png"), check_existing=True)
cam_data.show_background_images = True
bg = cam_data.background_images.new(); bg.image = img; bg.alpha = 1.0; bg.display_depth = "BACK"; bg.frame_method = "FIT"

# 像素 → 地面点（z=0）
bpy.context.view_layer.update()
def ground(u, v):
    d_cam = Vector(((u - cx)/fpx, -(v - cy)/fpx, -1.0))
    d = cam.matrix_world.to_3x3() @ d_cam
    t = -cam.location.z / d.z
    return cam.location + d*t
# 步道左右边缘（手描的路沿线上取点）
def on_line(p, q, v):
    return p[0] + (v - p[1]) * (q[0]-p[0]) / (q[1]-p[1])
Lp, Lq = (300,936), (783,505); Rp, Rq = (1560,936), (1052,565)
for v in (900, 700, 560):
    gl, gr = ground(on_line(Lp,Lq,v), v), ground(on_line(Rp,Rq,v), v)
    print("row %d: left %s right %s width %.2f m center x %.2f" % (v, tuple(round(x,2) for x in gl), tuple(round(x,2) for x in gr), (gr-gl).length, (gl.x+gr.x)/2))
