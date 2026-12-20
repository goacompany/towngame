import bpy, bmesh, math, json, sys
from mathutils import Vector, Matrix

OUT = sys.argv[-1] if sys.argv[-1].endswith('.js') else sys.argv[-2]
bpy.ops.wm.read_factory_settings(use_empty=True)
col = bpy.context.collection
GOLD, GEM_R, GEM_B, PEARL = [], [], [], []

def link(me, name, group, smooth=True, mods=()):
    ob = bpy.data.objects.new(name, me); col.objects.link(ob)
    for p in me.polygons: p.use_smooth = smooth
    for kind, kw in mods:
        m = ob.modifiers.new(kind, kind)
        for k, v in kw.items(): setattr(m, k, v)
    group.append(ob); return ob

def lathe(name, prof, seg, rfun=None, group=GOLD, subd=1):
    """prof: list of (r, z); rfun(theta, z, r) -> r modulation (fluting)."""
    bm = bmesh.new(); rings = []
    for (r, z) in prof:
        ring = []
        for i in range(seg):
            a = i / seg * math.tau
            rr = rfun(a, z, r) if rfun else r
            ring.append(bm.verts.new((rr * math.cos(a), rr * math.sin(a), z)))
        rings.append(ring)
    for k in range(len(rings) - 1):
        A, B = rings[k], rings[k + 1]
        for i in range(seg):
            j = (i + 1) % seg
            if A[i].co.xy.length < 1e-5 and B[i].co.xy.length < 1e-5: continue
            bm.faces.new((A[i], A[j], B[j], B[i]))
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
    me = bpy.data.meshes.new(name); bm.to_mesh(me); bm.free()
    return link(me, name, group, mods=[('SUBSURF', {'levels': subd, 'render_levels': subd})] if subd else [])

def torus(name, R, r, z, seg=48, mseg=8, group=GOLD):
    bm = bmesh.new()
    bpy.ops.mesh.primitive_torus_add(major_radius=R, minor_radius=r, major_segments=seg, minor_segments=mseg, location=(0, 0, z))
    ob = bpy.context.active_object; ob.name = name
    for p in ob.data.polygons: p.use_smooth = True
    group.append(ob); return ob

def sphere(name, rad, loc, group, seg=12, ring=8, scale=(1, 1, 1)):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=seg, ring_count=ring, radius=rad, location=loc)
    ob = bpy.context.active_object; ob.name = name; ob.scale = scale
    for p in ob.data.polygons: p.use_smooth = True
    group.append(ob); return ob

def gem(name, rad, loc, normal, group):
    # faceted brilliant-ish cut: icosphere sub 1, flattened along its normal
    bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=1, radius=rad, location=loc)
    ob = bpy.context.active_object; ob.name = name
    n = Vector(normal).normalized()
    ob.rotation_euler = n.to_track_quat('Z', 'Y').to_euler(); ob.scale = (1, 1.25, 0.55)
    group.append(ob); return ob

# ---------------- body: pedestal foot, fluted belly, shoulder, flared lip ----------------
Z0 = -1.0
body = [
    (0.0, Z0), (0.56, Z0), (0.6, Z0 + 0.05), (0.56, Z0 + 0.12), (0.42, Z0 + 0.18),  # foot disc
    (0.34, Z0 + 0.28), (0.36, Z0 + 0.36),  # waist
    (0.55, Z0 + 0.45), (0.8, Z0 + 0.62), (0.95, Z0 + 0.85), (1.0, Z0 + 1.08),  # belly
    (0.96, Z0 + 1.3), (0.84, Z0 + 1.5), (0.7, Z0 + 1.64), (0.66, Z0 + 1.72),  # shoulder/neck
    (0.78, Z0 + 1.8), (0.92, Z0 + 1.88), (0.94, Z0 + 1.94), (0.86, Z0 + 1.95), (0.72, Z0 + 1.86), (0.62, Z0 + 1.6), (0.0, Z0 + 1.55),  # lip + inside
]
def flutes(a, z, r):
    # gadroon fluting on the lower belly, fading out toward the equator
    t = (z - (Z0 + 0.42)) / 0.55
    if 0 < t < 1: return r * (1 + 0.045 * math.sin(math.pi * t) * math.cos(16 * a))
    return r
lathe('Body', body, 48, flutes, GOLD, 0)

# decorative rings
torus('BandMid', 1.0, 0.045, Z0 + 1.08, 48, 6)
torus('BandLow', 0.36, 0.04, Z0 + 0.32, 32, 8)
torus('BandNeck', 0.67, 0.035, Z0 + 1.7, 48, 8)
# pearl bead chain around the belly band
for i in range(36):
    a = i / 36 * math.tau
    sphere('Bead', 0.042, (1.04 * math.cos(a), 1.04 * math.sin(a), Z0 + 1.0), GOLD, 6, 4)
    sphere('Bead', 0.042, (1.04 * math.cos(a + math.pi / 36), 1.04 * math.sin(a + math.pi / 36), Z0 + 1.16), GOLD, 6, 4)

# gems on the belly band: big rubies alternating with sapphires, set in gold bezels
NG = 8
for i in range(NG):
    a = i / NG * math.tau + math.pi / 2  # +Y (front after the Y-up swap is -Z... see export) — first gem faces front
    p = Vector((1.075 * math.cos(a), 1.075 * math.sin(a), Z0 + 1.08)); n = Vector((math.cos(a), math.sin(a), 0))
    big = i % 2 == 0
    torus('Bezel', 0.13 if big else 0.09, 0.025, 0, 14, 4).matrix_world = Matrix.Translation(p - n * 0.02) @ n.to_track_quat('Z', 'Y').to_matrix().to_4x4()
    gem('Gem', 0.12 if big else 0.08, p + n * 0.02, n, GEM_R if big else GEM_B)

# ---------------- lid: fluted dome + crown finial ----------------
LZ = Z0 + 1.93
lid = [(0.0, LZ - 0.02), (0.9, LZ - 0.02), (0.97, LZ + 0.03), (0.9, LZ + 0.1), (0.78, LZ + 0.22), (0.6, LZ + 0.36), (0.38, LZ + 0.46), (0.22, LZ + 0.5), (0.16, LZ + 0.56), (0.18, LZ + 0.62), (0.0, LZ + 0.64)]
def lidfl(a, z, r):
    t = (z - (LZ + 0.1)) / 0.36
    if 0 < t < 1: return r * (1 + 0.06 * math.sin(math.pi * t) * math.cos(12 * a))
    return r
lathe('Lid', lid, 48, lidfl, GOLD, 0)
torus('LidRing', 0.92, 0.035, LZ + 0.06, 48, 6)
# crown: a band with 8 points, pearls on the tips, a ruby in front of each point, a big gem on top
CZ = LZ + 0.62
crown = [(0.0, CZ), (0.26, CZ), (0.3, CZ + 0.04), (0.3, CZ + 0.16), (0.27, CZ + 0.18), (0.24, CZ + 0.17), (0.24, CZ + 0.03), (0.0, CZ + 0.03)]
lathe('CrownBand', crown, 48, None, GOLD, 0)
for i in range(8):
    a = i / 8 * math.tau
    bpy.ops.mesh.primitive_cone_add(vertices=6, radius1=0.075, radius2=0.0, depth=0.26, location=(0.27 * math.cos(a), 0.27 * math.sin(a), CZ + 0.3))
    c = bpy.context.active_object; c.rotation_euler = (0, 0, a); GOLD.append(c)
    sphere('Pearl', 0.04, (0.27 * math.cos(a), 0.27 * math.sin(a), CZ + 0.45), PEARL, 10, 6)
    n = Vector((math.cos(a), math.sin(a), 0))
    gem('CrownGem', 0.045, Vector((0.31 * math.cos(a), 0.31 * math.sin(a), CZ + 0.1)), n, GEM_R if i % 2 == 0 else GEM_B)
# arches over the crown + orb + cross
for i in range(4):
    a = i / 4 * math.pi
    bpy.ops.mesh.primitive_torus_add(major_radius=0.24, minor_radius=0.022, major_segments=16, minor_segments=4, location=(0, 0, CZ + 0.18))
    t = bpy.context.active_object; t.rotation_euler = (math.pi / 2, 0, a)
    for p in t.data.polygons: p.use_smooth = True
    GOLD.append(t)
sphere('Orb', 0.08, (0, 0, CZ + 0.47), GOLD, 16, 10)
bpy.ops.mesh.primitive_cube_add(size=1, location=(0, 0, CZ + 0.62)); c = bpy.context.active_object; c.scale = (0.035, 0.035, 0.2); GOLD.append(c)
bpy.ops.mesh.primitive_cube_add(size=1, location=(0, 0, CZ + 0.66)); c = bpy.context.active_object; c.scale = (0.13, 0.035, 0.035); GOLD.append(c)
# cushion inside the crown (red velvet)
sphere('Velvet', 0.23, (0, 0, CZ + 0.14), GEM_R, 16, 8, (1, 1, 0.6))

# ---------------- ornate scroll handle (curve with bevel), on the side (-X) ----------------
cu = bpy.data.curves.new('Handle', 'CURVE'); cu.dimensions = '3D'; cu.bevel_depth = 0.055; cu.bevel_resolution = 2; cu.resolution_u = 10; cu.use_fill_caps = True
sp = cu.splines.new('BEZIER')
pts = [(-0.93, 0, Z0 + 1.55), (-1.35, 0, Z0 + 1.6), (-1.48, 0, Z0 + 1.2), (-1.3, 0, Z0 + 0.82), (-1.05, 0, Z0 + 0.72), (-1.1, 0, Z0 + 0.9)]
sp.bezier_points.add(len(pts) - 1)
for bp, co in zip(sp.bezier_points, pts):
    bp.co = co; bp.handle_left_type = bp.handle_right_type = 'AUTO'
# taper: thick at the top, thin scroll end
for k, bp in enumerate(sp.bezier_points): bp.radius = [1.15, 1.2, 1.1, 0.9, 0.7, 0.55][k]
hob = bpy.data.objects.new('Handle', cu); col.objects.link(hob); GOLD.append(hob)
# thumb rest leaf on top of the handle
sphere('Thumb', 0.11, (-1.12, 0, Z0 + 1.7), GOLD, 12, 8, (1.4, 0.7, 0.45))

# ---------------- export (Z-up -> Y-up, front = +Z in three.js which is -Y here) ----------------
def export(objs, flat=False):
    dg = bpy.context.evaluated_depsgraph_get()
    out = {'pos': [], 'nor': [], 'idx': []}
    base = 0
    def to3(v): return [round(v[0], 4), round(v[2], 4), round(-v[1], 4)]
    for ob in objs:
        ev = ob.evaluated_get(dg); me = ev.to_mesh()
        M = ob.matrix_world; N = M.to_3x3().inverted().transposed()
        me.calc_loop_triangles()
        if flat:
            for t in me.loop_triangles:
                n = (N @ t.normal).normalized()
                for vi in t.vertices:
                    out['pos'] += to3(M @ me.vertices[vi].co); out['nor'] += to3(n)
                out['idx'] += [base, base + 1, base + 2]; base += 3
        else:
            for v in me.vertices:
                out['pos'] += to3(M @ v.co); out['nor'] += to3((N @ v.normal).normalized())
            for t in me.loop_triangles: out['idx'] += [base + i for i in t.vertices]
            base += len(me.vertices)
        ev.to_mesh_clear()
    return out

bpy.context.view_layer.update()
model = {'gold': export(GOLD), 'ruby': export(GEM_R[:-1], True) , 'velvet': export(GEM_R[-1:]), 'sapphire': export(GEM_B, True), 'pearl': export(PEARL)}
for k, v in model.items(): print(k, 'verts', len(v['pos']) // 3, 'tris', len(v['idx']) // 3)
with open(OUT, 'w') as f:
    f.write('// golden chamber pot built in Blender (pot_bl.py): fluted belly, bead chain, jewelled band, crown lid, scroll handle\n')
    f.write('export default ' + json.dumps(model, separators=(',', ':')) + ';\n')

if '--render' in sys.argv:
    sc = bpy.context.scene
    sc.render.engine = 'CYCLES'; sc.cycles.samples = 32; sc.cycles.device = 'CPU'
    sc.render.resolution_x, sc.render.resolution_y = 700, 700
    world = bpy.data.worlds.new('W'); sc.world = world; world.use_nodes = True
    bg = world.node_tree.nodes['Background']; bg.inputs[0].default_value = (0.55, 0.7, 0.9, 1); bg.inputs[1].default_value = 1.0
    def pmat(name, c, metal, rough):
        m = bpy.data.materials.new(name); m.use_nodes = True; b = m.node_tree.nodes['Principled BSDF']
        b.inputs['Base Color'].default_value = c; b.inputs['Metallic'].default_value = metal; b.inputs['Roughness'].default_value = rough; return m
    gm, rm, sm, pm = pmat('g', (1, 0.72, 0.2, 1), 1, 0.25), pmat('r', (0.8, 0.02, 0.08, 1), 0, 0.05), pmat('s', (0.05, 0.2, 0.9, 1), 0, 0.05), pmat('p', (0.95, 0.93, 0.88, 1), 0, 0.3)
    for o in GOLD: o.data.materials.append(gm)
    for o in GEM_R: o.data.materials.append(rm)
    for o in GEM_B: o.data.materials.append(sm)
    for o in PEARL: o.data.materials.append(pm)
    sun = bpy.data.objects.new('Sun', bpy.data.lights.new('Sun', 'SUN')); sun.data.energy = 4
    sun.rotation_euler = (math.radians(45), math.radians(15), math.radians(-30)); col.objects.link(sun)
    cam = bpy.data.objects.new('Cam', bpy.data.cameras.new('Cam')); col.objects.link(cam); sc.camera = cam
    cam.location = (1.6, -5.2, 1.4); cam.rotation_euler = (math.radians(84), 0, math.radians(17)); cam.data.lens = 50
    sc.render.filepath = OUT.replace('.js', '_preview.png')
    bpy.ops.render.render(write_still=True)
