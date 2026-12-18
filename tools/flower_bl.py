import bpy, math, json, sys, random
from mathutils import Vector

OUT = sys.argv[-1]  # usage: python flower_bl.py [--render] path/to/flowermodel.js  (needs the bpy module)
random.seed(7)
bpy.ops.wm.read_factory_settings(use_empty=True)

# ---------------- petal construction ----------------
NU, NV = 5, 4

def wprof(u):
    return math.sqrt(max(u, 0.0)) * math.sqrt(max(1 - u ** 2.4, 0.0)) + 0.06 * u

def petal(phi, L, W, tilt, curl, cup, r0, z0, ruffle, shade, NU=5, NV=4):
    verts, cols = [], []
    r, z = r0, z0
    prev_th = math.radians(tilt)
    rows = []
    for i in range(NU + 1):
        u = i / NU * 0.97
        th = math.radians(tilt + curl * u)
        if i > 0:
            mid = (th + prev_th) / 2
            r += L / NU * math.cos(mid)
            z += L / NU * math.sin(mid)
        prev_th = th
        nr, nz = -math.sin(th), math.cos(th)
        row = []
        for j in range(NV + 1):
            v = -1 + 2 * j / NV
            w = W * wprof(u)
            across = v * w
            d = cup * W * v * v * wprof(u) - 0.035 * W * (1 - abs(v)) * (1 - u)  # cup + midrib crease
            d += ruffle * W * math.sin(v * math.pi * 1.5) * u ** 3            # wavy tip
            rad, up = r + nr * d, z + nz * d
            x = rad * math.cos(phi) - across * math.sin(phi)
            y = rad * math.sin(phi) + across * math.cos(phi)
            row.append(len(verts)); verts.append((x, y, up))
            c = shade * (0.70 + 0.30 * u ** 0.7) - 0.07 * (1 - abs(v)) * (1 - u)
            cols.append((c, c, c))
        rows.append(row)
    faces = []
    for i in range(NU):
        for j in range(NV):
            faces.append((rows[i][j], rows[i][j + 1], rows[i + 1][j + 1], rows[i + 1][j]))
    return verts, faces, cols

def head(state):
    V, F, C = [], [], []
    def add(p):
        o = len(V); V.extend(p[0]); F.extend([tuple(o + k for k in f) for f in p[1]]); C.extend(p[2])
    jit = random.Random(3)
    for k in range(6):  # outer ring
        phi = k / 6 * math.tau + jit.uniform(-0.05, 0.05)
        if state == 'open':
            add(petal(phi, 0.62, 0.36, 14, -26, 0.30, 0.07, 0.0, 0.05, 1.0))
        else:
            add(petal(phi, 0.50, 0.21, 80, 34, 0.75, 0.06 + 0.012 * (k % 2), 0.0, 0.0, 1.0))
    for k in range(5):  # inner ring
        phi = (k + 0.5) / 5 * math.tau
        if state == 'open':
            add(petal(phi, 0.42, 0.30, 42, -18, 0.40, 0.05, 0.035, 0.04, 1.08, 4, 3))
        else:
            add(petal(phi, 0.40, 0.15, 86, 30, 0.8, 0.035, 0.02, 0.0, 1.08, 4, 3))
    return V, F, C

# ---------------- other parts ----------------
def grid_surface(fn, nu, nv, color_fn):
    V, F, C = [], [], []
    for i in range(nu + 1):
        for j in range(nv + 1):
            V.append(fn(i / nu, j / nv)); C.append(color_fn(i / nu, j / nv))
    for i in range(nu):
        for j in range(nv):
            a = i * (nv + 1) + j
            F.append((a, a + 1, a + nv + 2, a + nv + 1))
    return V, F, C

def merge(parts):
    V, F, C = [], [], []
    for p in parts:
        o = len(V); V.extend(p[0]); F.extend([tuple(o + k for k in f) for f in p[1]]); C.extend(p[2])
    return V, F, C

G1, G2 = (0.20, 0.50, 0.17), (0.42, 0.74, 0.28)
def mix(a, b, t): return tuple(a[k] + (b[k] - a[k]) * t for k in range(3))

def base():
    # receptacle bulb + 5 sepals hugging the bud
    bulb = grid_surface(lambda u, v: (0.085 * math.sin(math.pi * u) * math.cos(v * math.tau),
                                      0.085 * math.sin(math.pi * u) * math.sin(v * math.tau),
                                      -0.09 + 0.12 * (1 - math.cos(math.pi * u)) / 2 * 1.0), 3, 6, lambda u, v: mix(G1, G2, u))
    parts = [bulb]
    for k in range(5):
        phi = k / 5 * math.tau + 0.3
        p = petal(phi, 0.24, 0.12, 16, -12, 0.5, 0.05, -0.07, 0.0, 1.0, 3, 2)
        p = (p[0], p[1], [mix(G1, G2, 0.3 + 0.7 * (c[0] - 0.6) / 0.4) for c in p[2]])
        parts.append(p)
    return merge(parts)

def disc():
    Y1, Y2 = (1.0, 0.86, 0.18), (0.95, 0.55, 0.08)
    def f(u, v):
        a = v * math.tau
        r = 0.11 * math.sin(u * math.pi / 2)
        bump = 0.008 * math.sin(a * 9) * math.sin(u * math.pi)
        return (r * math.cos(a), r * math.sin(a), 0.09 + 0.06 * math.cos(u * math.pi / 2) + bump)
    return grid_surface(f, 3, 10, lambda u, v: mix(Y1, Y2, u ** 1.5))

def stem():
    def curve(t): return 0.05 * math.sin(math.pi * t) * math.sin(math.pi * t * 0.8 + 0.4)
    st = grid_surface(lambda u, v: (curve(u) + (0.055 - 0.02 * u) * math.cos(v * math.tau),
                                    (0.055 - 0.02 * u) * math.sin(v * math.tau), u - 0.02), 4, 5, lambda u, v: mix(G1, G2, 0.2 + 0.5 * u))
    parts = [st]
    for k, (h, phi, L) in enumerate([(0.28, 0.3, 0.5), (0.52, 0.3 + math.pi + 0.4, 0.42)]):
        p = petal(phi, L, 0.2, 40, -55, 0.45, 0.03, h, 0.03, 1.0, 4, 2)
        p = (p[0], p[1], [mix(G1, G2, (c[0] - 0.6) / 0.4) for c in p[2]])
        parts.append(p)
    return merge(parts)

# ---------------- build in Blender ----------------
def make_obj(name, data, key_data=None):
    V, F, C = data
    me = bpy.data.meshes.new(name); me.from_pydata(V, [], F); me.update()
    ob = bpy.data.objects.new(name, me); bpy.context.collection.objects.link(ob)
    ca = me.color_attributes.new('Col', 'FLOAT_COLOR', 'POINT')
    for i, c in enumerate(C): ca.data[i].color = (c[0], c[1], c[2], 1)
    for p in me.polygons: p.use_smooth = True
    if key_data:
        ob.shape_key_add(name='Basis')
        k = ob.shape_key_add(name='Open')
        for i, v in enumerate(key_data[0]): k.data[i].co = v
    return ob

closed, opened = head('closed'), head('open')
H = make_obj('Head', closed, opened)
B = make_obj('Base', base())
D = make_obj('Disc', disc())
S = make_obj('Stem', stem())

def tri_export(ob, open_coords=None):
    me = ob.data
    me.calc_loop_triangles()
    def to3(v): return [round(v[0], 4), round(v[2], 4), round(-v[1], 4)]  # Z-up -> Y-up
    out = {'pos': [], 'nor': [], 'col': [], 'idx': []}
    col = me.color_attributes['Col'].data
    for v in me.vertices:
        out['pos'] += to3(v.co); out['nor'] += to3(v.normal)
        c = col[v.index].color; out['col'] += [round(c[0], 3), round(c[1], 3), round(c[2], 3)]
    for t in me.loop_triangles: out['idx'] += list(t.vertices)
    if open_coords is not None:
        for v, co in zip(me.vertices, open_coords): v.co = co
        me.update()
        out['posOpen'] = []; out['norOpen'] = []
        for v in me.vertices:
            out['posOpen'] += to3(v.co); out['norOpen'] += to3(v.normal)
        for v, co in zip(me.vertices, closed[0]): v.co = co
        me.update()
    return out

model = {'head': tri_export(H, opened[0]), 'base': tri_export(B), 'disc': tri_export(D), 'stem': tri_export(S)}
for k, v in model.items(): print(k, 'verts', len(v['pos']) // 3, 'tris', len(v['idx']) // 3)
with open(OUT, 'w') as f:
    f.write('// flower model built in Blender (flower_bl.py): bud petals with an "open" morph, calyx, disc, stem with leaves\n')
    f.write('export default ' + json.dumps(model, separators=(',', ':')) + ';\n')

# ---------------- preview render ----------------
if '--render' in sys.argv:
    sc = bpy.context.scene
    sc.render.engine = 'CYCLES'; sc.cycles.samples = 24; sc.cycles.device = 'CPU'
    sc.render.resolution_x, sc.render.resolution_y = 1000, 420
    world = bpy.data.worlds.new('W'); sc.world = world; world.use_nodes = True
    world.node_tree.nodes['Background'].inputs[0].default_value = (0.75, 0.87, 0.98, 1); world.node_tree.nodes['Background'].inputs[1].default_value = 0.8
    def vc_mat(name, tint):
        m = bpy.data.materials.new(name); m.use_nodes = True
        nt = m.node_tree; bsdf = nt.nodes['Principled BSDF']
        a = nt.nodes.new('ShaderNodeVertexColor'); a.layer_name = 'Col'
        mul = nt.nodes.new('ShaderNodeMix'); mul.data_type = 'RGBA'; mul.blend_type = 'MULTIPLY'; mul.inputs[0].default_value = 1
        mul.inputs[6].default_value = tint
        nt.links.new(a.outputs[0], mul.inputs[7]); nt.links.new(mul.outputs[2], bsdf.inputs['Base Color'])
        bsdf.inputs['Roughness'].default_value = 0.6
        return m
    pet = vc_mat('pet', (1.0, 0.42, 0.55, 1))
    for o in (H, B, D, S): bpy.data.objects.remove(o)
    for n, a in enumerate([0, 0.35, 0.7, 1.0]):
        x = -2.1 + n * 1.4
        V = [tuple(c + (o - c) * a for c, o in zip(cv, ov)) for cv, ov in zip(closed[0], opened[0])]
        h = make_obj('H%d' % n, (V, closed[1], closed[2])); h.location = (x, 0, 1.0); h.data.materials.append(pet)
        for nm, dat, z, sc_ in (('B', base(), 1.0, 1), ('D', disc(), 1.0, max(a, 0.05)), ('S', stem(), 0, 1)):
            o = make_obj(nm + str(n), dat); o.location = (x, 0, z); o.scale = (sc_, sc_, sc_); o.data.materials.append(vc_mat(nm, (1, 1, 1, 1)))
    sun = bpy.data.objects.new('Sun', bpy.data.lights.new('Sun', 'SUN')); sun.data.energy = 3.5
    sun.rotation_euler = (math.radians(40), math.radians(10), math.radians(30)); bpy.context.collection.objects.link(sun)
    cam = bpy.data.objects.new('Cam', bpy.data.cameras.new('Cam')); bpy.context.collection.objects.link(cam); sc.camera = cam
    cam.location = (0, -5.0, 3.6); cam.rotation_euler = (math.radians(58), 0, 0); cam.data.lens = 40
    sc.render.filepath = OUT.replace('.js', '_preview.png')
    bpy.ops.render.render(write_still=True)
