import bpy, os
sc = bpy.context.scene; out = r"__DIR__/test"
sc.cycles.samples = 16
sc.render.image_settings.file_format = "PNG"; sc.render.image_settings.color_mode = "RGBA"
for f in (1, 70, 150, 222):
    sc.frame_set(f); sc.render.filepath = os.path.join(out, "f%03d.png" % f)
    bpy.ops.render.render(write_still=True)
print("done")
