import bpy
sc = bpy.context.scene; dg = bpy.context.evaluated_depsgraph_get()
objs = [o for o in bpy.data.objects if o.type == "MESH" and o.parent and o.parent.type == "ARMATURE" and not o.hide_render]
for f in (1, 30, 70, 110, 150):
    sc.frame_set(f); dg = bpy.context.evaluated_depsgraph_get()
    zs = []; ys = []
    for o in objs:
        e = o.evaluated_get(dg); m = e.to_mesh(); mw = e.matrix_world
        for v in m.vertices:
            w = mw @ v.co; zs.append(w.z); ys.append(w.y)
        e.to_mesh_clear()
    print(f, "min z %.3f  max z %.3f  y %.2f" % (min(zs), max(zs), sum(ys)/len(ys)))
arm = next(o for o in bpy.data.objects if o.type == "ARMATURE"); print("arm z", arm.location.z, "objs", [o.name for o in objs])
