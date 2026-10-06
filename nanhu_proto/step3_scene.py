import bpy, math
from mathutils import Vector, Euler
sc = bpy.context.scene
# ---- 看不见的地面：只接收影子（Cycles 的 Shadow Catcher）
me = bpy.data.meshes.new("Ground"); ground = bpy.data.objects.new("ShadowCatcher", me)
s = 40; me.from_pydata([(-6,-2,0),(6,-2,0),(6,s,0),(-6,s,0)], [], [(0,1,2,3)])
sc.collection.objects.link(ground); ground.is_shadow_catcher = True
mat = bpy.data.materials.new("CatcherMat"); mat.use_nodes = True
mat.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (0.75,0.72,0.68,1)
me.materials.append(mat)
# 两侧路沿（高约 0.25 m）做成遮挡盒+接影子，角色走近路边时影子会落在路沿上
def box(name, x0, x1, h):
    m = bpy.data.meshes.new(name); o = bpy.data.objects.new(name, m)
    vs = [(x0,-2,0),(x1,-2,0),(x1,s,0),(x0,s,0),(x0,-2,h),(x1,-2,h),(x1,s,h),(x0,s,h)]
    fs = [(4,5,6,7),(0,1,5,4),(1,2,6,5),(2,3,7,6),(3,0,4,7)]
    m.from_pydata(vs, [], fs); sc.collection.objects.link(o); o.is_shadow_catcher = True; m.materials.append(mat)
box("CurbL", -2.3, -1.72, 0.25); box("CurbR", 2.08, 2.6, 0.25)

# ---- 太阳：从右后方照来（阴影朝左前方），偏高的午后
sun_d = bpy.data.lights.new("Sun", "SUN"); sun = bpy.data.objects.new("Sun", sun_d); sc.collection.objects.link(sun)
sun_d.energy = 4.0; sun_d.angle = math.radians(1.5); sun_d.color = (1.0, 0.96, 0.9)
direction = Vector((-0.55, 0.45, -0.70)).normalized()          # 光的行进方向
sun.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
# 环境光：天空蓝
world = sc.world or bpy.data.worlds.new("World"); sc.world = world; world.use_nodes = True
bgn = world.node_tree.nodes.get("Background"); bgn.inputs["Color"].default_value = (0.55,0.72,0.95,1); bgn.inputs["Strength"].default_value = 0.9

# ---- 渲染设置
sc.render.engine = "CYCLES"
try:
    prefs = bpy.context.preferences.addons["cycles"].preferences; prefs.compute_device_type = "METAL"; prefs.get_devices()
    for d in prefs.devices: d.use = True
    sc.cycles.device = "GPU"
except Exception as e: print("GPU setup:", e)
sc.cycles.samples = 48; sc.cycles.use_denoising = True
sc.render.film_transparent = True
sc.view_settings.view_transform = "Standard"; sc.view_settings.look = "None"
sc.render.fps = 24
print("devices:", [(d.name, d.use) for d in bpy.context.preferences.addons["cycles"].preferences.devices])

# ---- 角色材质：偏动漫的平涂感（保留贴图颜色，粗糙度拉满，加一点自发光压暗部）
meshes = [o for o in bpy.data.objects if o.type == "MESH" and o.parent and o.parent.type == "ARMATURE"]
for o in bpy.data.objects:
    if o.name == "Icosphere": print("Icosphere parent", o.parent, "hide_render", o.hide_render, "dims", tuple(o.dimensions))
for m in {s.material for o in meshes for s in o.material_slots if s.material}:
    if not m.use_nodes: continue
    nt = m.node_tree; p = next((n for n in nt.nodes if n.type == "BSDF_PRINCIPLED"), None)
    if not p: continue
    p.inputs["Roughness"].default_value = 1.0
    p.inputs["Specular IOR Level"].default_value = 0.0
    bc = p.inputs["Base Color"]
    if bc.is_linked:
        nt.links.new(bc.links[0].from_socket, p.inputs["Emission Color"])
    else:
        p.inputs["Emission Color"].default_value = bc.default_value
    p.inputs["Emission Strength"].default_value = 0.35
print("materials tuned:", len({s.material for o in meshes for s in o.material_slots if s.material}))
