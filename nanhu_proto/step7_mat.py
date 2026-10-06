import bpy
fixed = []
for m in bpy.data.materials:
    if not m.use_nodes: continue
    nt = m.node_tree; N = nt.nodes
    em = next((n for n in N if n.type == "EMISSION"), None)
    tr = next((n for n in N if n.type == "BSDF_TRANSPARENT"), None)
    mix = next((n for n in N if n.type == "MIX_SHADER"), None)
    lp = next((n for n in N if n.type == "LIGHT_PATH"), None)
    if not (em and tr and mix and lp): continue
    col_src = em.inputs["Color"].links[0].from_socket if em.inputs["Color"].is_linked else None
    diff = N.new("ShaderNodeBsdfDiffuse"); diff.location = (tr.location.x, tr.location.y - 200)
    if col_src: nt.links.new(col_src, diff.inputs["Color"])
    else: diff.inputs["Color"].default_value = em.inputs["Color"].default_value
    look = N.new("ShaderNodeMixShader"); look.inputs["Fac"].default_value = 0.5
    look.location = (mix.location.x - 200, mix.location.y - 250)
    nt.links.new(em.outputs[0], look.inputs[1]); nt.links.new(diff.outputs[0], look.inputs[2])
    for l in list(mix.inputs[1].links) + list(mix.inputs[2].links): nt.links.remove(l)
    nt.links.new(diff.outputs[0], mix.inputs[1])     # 非相机光线：漫反射（会挡光、会投影）
    nt.links.new(look.outputs[0], mix.inputs[2])     # 相机光线：一半平涂 + 一半受光
    em.inputs["Strength"].default_value = 1.0
    N.remove(tr); fixed.append(m.name)
print("fixed unlit materials:", fixed)
