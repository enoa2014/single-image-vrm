import bpy, os, mathutils, shutil, tempfile
W = r"__DIR__"
# 清空场景（不重置文件，避免丢失窗口上下文）
for o in list(bpy.data.objects): bpy.data.objects.remove(o, do_unlink=True)
for c in list(bpy.data.collections): bpy.data.collections.remove(c)
bpy.context.scene.name = "Claude"
win = bpy.context.window_manager.windows[0]
area = next(a for a in win.screen.areas if a.type == "VIEW_3D")
with bpy.context.temp_override(window=win, area=area, region=area.regions[-1], scene=bpy.context.scene, view_layer=bpy.context.view_layer):
    glb = os.path.join(tempfile.gettempdir(), "Seed-san.glb")  # 导入器只认 .glb 扩展名
    shutil.copyfile(os.path.join(W, "Seed-san.vrm"), glb)
    bpy.ops.import_scene.gltf(filepath=glb)
arm = [o for o in bpy.data.objects if o.type == "ARMATURE"]
meshes = [o for o in bpy.data.objects if o.type == "MESH"]
print("armatures:", [a.name for a in arm], "meshes:", [m.name for m in meshes])
a = arm[0]
print("bones:", len(a.data.bones), [b.name for b in a.data.bones][:70])
bb = [m.matrix_world @ mathutils.Vector(c) for m in meshes for c in m.bound_box]
print("bbox min", [round(min(v[i] for v in bb),3) for i in range(3)], "max", [round(max(v[i] for v in bb),3) for i in range(3)])
print("arm loc/rot/scale", tuple(a.location), tuple(round(x,3) for x in a.rotation_euler), tuple(a.scale), "parent", a.parent)
