import bpy
o = bpy.data.objects.get("robo_arm")
if o: o.hide_render = True; o.hide_viewport = True
print("robo_arm hidden")
