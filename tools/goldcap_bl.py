# Renders a gold "matcap" (a lit sphere seen head-on) in Cycles: polished yellow gold in a studio with softboxes.
import bpy, math, sys
OUT = sys.argv[-1]
bpy.ops.wm.read_factory_settings(use_empty=True)
sc = bpy.context.scene; col = sc.collection
sc.render.engine = 'CYCLES'; sc.cycles.samples = 128; sc.cycles.device = 'CPU'; sc.cycles.use_denoising = True
sc.render.resolution_x = sc.render.resolution_y = 512; sc.render.film_transparent = True
sc.view_settings.view_transform = 'Standard'; sc.view_settings.look = 'None'
bpy.ops.mesh.primitive_uv_sphere_add(segments=128, ring_count=64, radius=1.0)
s = bpy.context.active_object
for p in s.data.polygons: p.use_smooth = True
m = bpy.data.materials.new('Gold'); m.use_nodes = True; b = m.node_tree.nodes['Principled BSDF']
b.inputs['Base Color'].default_value = (1.0, 0.64, 0.17, 1); b.inputs['Metallic'].default_value = 1.0; b.inputs['Roughness'].default_value = 0.2
s.data.materials.append(m)
# studio: soft warm surround, a dark floor under the sphere (darker gold toward the bottom), bright cards around
w = bpy.data.worlds.new('W'); sc.world = w; w.use_nodes = True
w.node_tree.nodes['Background'].inputs[0].default_value = (0.7, 0.6, 0.46, 1); w.node_tree.nodes['Background'].inputs[1].default_value = 1.0
bpy.ops.mesh.primitive_plane_add(size=5, location=(0, 0, -3.2))
fl = bpy.context.active_object; fm = bpy.data.materials.new('Floor'); fm.use_nodes = True
fm.node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value = (0.06, 0.04, 0.02, 1); fm.node_tree.nodes['Principled BSDF'].inputs['Roughness'].default_value = 0.9
fl.data.materials.append(fm)
def area(name, size, loc, energy, color=(1, 1, 1), sx=None):
    L = bpy.data.lights.new(name, 'AREA'); L.shape = 'RECTANGLE'; L.size = size; L.size_y = sx or size; L.energy = energy; L.color = color
    o = bpy.data.objects.new(name, L); o.location = loc; col.objects.link(o)
    d = o.location.normalized(); o.rotation_euler = (-d).to_track_quat('-Z', 'Y').to_euler(); return o
from mathutils import Vector
area('Key', 3.0, Vector((-3.0, -4.0, 3.5)), 260, (1, 0.97, 0.92), 1.4)
area('Strip', 0.5, Vector((4.0, -2.0, 1.0)), 140, (1, 0.95, 0.85), 5.0)
area('Top', 4.0, Vector((0.5, 1.0, 5.0)), 160, (1, 1, 1))

cam = bpy.data.objects.new('Cam', bpy.data.cameras.new('Cam')); col.objects.link(cam); sc.camera = cam
cam.data.type = 'ORTHO'; cam.data.ortho_scale = 2.0; cam.location = (0, -10, 0); cam.rotation_euler = (math.radians(90), 0, 0)
sc.render.filepath = OUT
bpy.ops.render.render(write_still=True)
