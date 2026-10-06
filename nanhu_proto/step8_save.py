import bpy, os
sc = bpy.context.scene
sc.world.node_tree.nodes["Background"].inputs["Strength"].default_value = 1.6
bpy.data.objects["Sun"].data.energy = 3.2
sc.cycles.samples = 24; sc.cycles.use_adaptive_sampling = True; sc.cycles.use_denoising = True
sc.render.use_persistent_data = True
sc.render.resolution_percentage = 75
sc.render.filepath = r"__DIR__/frames/f_"
sc.render.image_settings.file_format = "PNG"; sc.render.image_settings.color_mode = "RGBA"
bpy.ops.wm.save_as_mainfile(filepath=r"__DIR__/nanhu_walk.blend", copy=True)
print("saved; frames", sc.frame_start, sc.frame_end)
