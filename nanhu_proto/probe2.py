import bpy
for o in bpy.data.objects:
    if o.type != "MESH" or o.hide_render: continue
    print(o.name, "visible_shadow", o.visible_shadow, "is_catcher", o.is_shadow_catcher)
    for s in o.material_slots:
        m = s.material
        if not m: continue
        p = next((n for n in m.node_tree.nodes if n.type == "BSDF_PRINCIPLED"), None)
        al = p.inputs["Alpha"] if p else None
        print("   ", m.name, "alpha linked" if al and al.is_linked else ("alpha=%.2f" % al.default_value if al else "-"),
              "| links into alpha from:", al.links[0].from_node.name if al and al.is_linked else "", "| surface_render_method", getattr(m, "surface_render_method", "?"))
