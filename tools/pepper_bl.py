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


# ---------------- the pod: a swept, lobed, tapering curved tube ----------------
def C(t):  # centreline, top (t=0) to tip (t=1)
    return Vector((0.5 * t ** 2.2 - 0.12 * t, 0.0, 0.92 - 1.95 * t + 0.12 * t ** 3))
def R(t):
    sh = min(1.0, 0.72 + t * 4.0)                 # rounded shoulder at the top
    return 0.56 * sh * max(0.0, 1 - t ** 1.7) ** 0.75 + 0.012
NR, NS = 46, 36
bm = bmesh.new(); rings = []
for k in range(NR + 1):
    t = k / NR
    p = C(t); T = (C(min(1, t + 0.01)) - C(max(0, t - 0.01))).normalized()
    N = T.cross(Vector((0, 1, 0))).normalized(); B = T.cross(N)
    ring = []
    for i in range(NS):
        a = i / NS * math.tau
        r = R(t) * (1 + 0.075 * math.cos(3 * a) * (1 - t) ** 0.6 + 0.015 * math.sin(9 * a + t * 12))  # 3 lobes, faint wrinkles
        ring.append(bm.verts.new(p + (N * math.cos(a) + B * math.sin(a)) * r))
    rings.append(ring)
for k in range(NR):
    for i in range(NS):
        j = (i + 1) % NS; bm.faces.new((rings[k][i], rings[k][j], rings[k + 1][j], rings[k + 1][i]))
top = bm.verts.new(C(0) + Vector((0, 0, 0.06))); tip = bm.verts.new(C(1) + (C(1) - C(0.97)).normalized() * 0.03)
for i in range(NS):
    j = (i + 1) % NS; bm.faces.new((rings[0][j], rings[0][i], top)); bm.faces.new((rings[NR][i], rings[NR][j], tip))
bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
me = bpy.data.meshes.new('Pod'); bm.to_mesh(me); bm.free(); link(me, 'Pod', GOLD)

TOPZ = C(0).z
# sepals: five drooping leaves hugging the shoulder
for i in range(5):
    a = i / 5 * math.tau + 0.3
    s = sphere('Sepal', 0.2, (0.33 * math.cos(a), 0.33 * math.sin(a), TOPZ + 0.02), GOLD, 12, 8, (1.5, 0.8, 0.28))
    s.rotation_euler = (0, 0.45, a)
cyl = bpy.ops.mesh.primitive_cylinder_add(vertices=16, radius=0.26, depth=0.1, location=(0, 0, TOPZ + 0.06)); GOLD.append(bpy.context.active_object)
# curled stem
cu = bpy.data.curves.new('Stem', 'CURVE'); cu.dimensions = '3D'; cu.bevel_depth = 0.075; cu.bevel_resolution = 2; cu.resolution_u = 10; cu.use_fill_caps = True
sp = cu.splines.new('BEZIER'); pts = [(0, 0, TOPZ + 0.05), (0.04, 0, TOPZ + 0.45), (0.2, 0, TOPZ + 0.75), (0.42, 0, TOPZ + 0.78)]
sp.bezier_points.add(len(pts) - 1)
for k, (bp, co) in enumerate(zip(sp.bezier_points, pts)):
    bp.co = co; bp.handle_left_type = bp.handle_right_type = 'AUTO'; bp.radius = [1.2, 1.0, 0.85, 0.7][k]
so = bpy.data.objects.new('Stem', cu); col.objects.link(so); GOLD.append(so)

# a little crown sitting on the sepals, around the stem
CZ = TOPZ + 0.1
crown = [(0.0, CZ), (0.26, CZ), (0.3, CZ + 0.04), (0.3, CZ + 0.16), (0.27, CZ + 0.18), (0.24, CZ + 0.17), (0.24, CZ + 0.03), (0.0, CZ + 0.03)]
lathe('CrownBand', crown, 48, None, GOLD, 0)
for i in range(8):
    a = i / 8 * math.tau
    bpy.ops.mesh.primitive_cone_add(vertices=6, radius1=0.075, radius2=0.0, depth=0.26, location=(0.27 * math.cos(a), 0.27 * math.sin(a), CZ + 0.3))
    c = bpy.context.active_object; c.rotation_euler = (0, 0, a); GOLD.append(c)
    sphere('Pearl', 0.04, (0.27 * math.cos(a), 0.27 * math.sin(a), CZ + 0.45), PEARL, 10, 6)
    n = Vector((math.cos(a), math.sin(a), 0))
    gem('CrownGem', 0.045, Vector((0.31 * math.cos(a), 0.31 * math.sin(a), CZ + 0.1)), n, GEM_R if i % 2 == 0 else GEM_B)

# jewels set down the front of the pod (front = -Y here, +Z in three.js after the swap... the game spins it anyway)
for k, t in enumerate([0.22, 0.4, 0.58]):
    p = C(t); r = R(t)
    n = Vector((0, -1, 0)); big = k != 1
    loc = p + n * r * 1.04
    torus('Bezel', 0.1 if big else 0.075, 0.022, 0, 14, 4).matrix_world = Matrix.Translation(loc - n * 0.02) @ n.to_track_quat('Z', 'Y').to_matrix().to_4x4()
    gem('Gem', 0.09 if big else 0.065, loc + n * 0.015, n, GEM_R if big else GEM_B)
# velvet placeholder (keeps the export keys the game expects): a tiny cushion inside the crown
sphere('Velvet', 0.2, (0, 0, CZ + 0.1), GEM_R, 16, 8, (1, 1, 0.5))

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
    f.write('// Midas golden chili pepper (미다스의 고추) built in Blender (pepper_bl.py): lobed curved pod, sepals, curled stem, crown, gems\n')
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
    cam.location = (1.6, -5.6, 0.4); cam.rotation_euler = (math.radians(88), 0, math.radians(16)); cam.data.lens = 50
    sc.render.filepath = OUT.replace('.js', '_preview.png')
    bpy.ops.render.render(write_still=True)
