import bpy
for name in ("body_bake", "hair", "huku_bake"):
    m = bpy.data.materials[name]
    print("==", name)
    for n in m.node_tree.nodes: print("  ", n.type, n.name, getattr(n, "image", None) and n.image.name)
    for l in m.node_tree.links: print("    ", l.from_node.name, l.from_socket.name, "->", l.to_node.name, l.to_socket.name)
