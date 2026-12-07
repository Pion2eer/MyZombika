# OBJ (Sculta --scene) + цвета из .sculta -> воксельная модель (1 ед. = 1 воксель)
import sys, re, json, numpy as np
src, obj, out = sys.argv[1:4]
txt = open(src).read()
# имя части -> цвет: ищем "name = ..." блок и первый mat/color в нём
cols = {}
blocks = re.split(r'\n(?=[A-Za-z_]\w*\s*=)', '\n' + txt)
for b in blocks:
    m = re.match(r'\s*([A-Za-z_]\w*)\s*=', b)
    c = re.search(r'color=\(([\d.]+),\s*([\d.]+),\s*([\d.]+)', b)
    if m and c: cols[m.group(1)] = tuple(int(round(float(v) * 255)) for v in c.groups())
V = []; parts = {}; cur = None
for line in open(obj):
    if line.startswith('o '): cur = line.split()[1]; parts.setdefault(cur, [])
    elif line.startswith('v '): V.append([float(x) for x in line.split()[1:4]])
    elif line.startswith('f '):
        idx = [int(t.split('/')[0]) - 1 for t in line.split()[1:]]
        for i in range(1, len(idx) - 1): parts[cur].append((idx[0], idx[i], idx[i + 1]))
V = np.array(V)
lo = np.floor(V.min(0)).astype(int); hi = np.ceil(V.max(0)).astype(int)
lo[2] = 0  # опора на земле
pad = np.array([1, 1, 0]); lo -= pad; hi += pad
nx, ny, nz = (hi - lo)
SS = 3  # подвыборки на ось
def inside(tris, P):
    # чётность пересечений луча +z из точек P (N,3) с треугольниками
    A, B, C = V[tris[:, 0]], V[tris[:, 1]], V[tris[:, 2]]
    res = np.zeros(len(P), bool)
    px, py, pz = P[:, 0][:, None], P[:, 1][:, None], P[:, 2][:, None]
    d = (B[:, 1] - C[:, 1]) * (A[:, 0] - C[:, 0]) + (C[:, 0] - B[:, 0]) * (A[:, 1] - C[:, 1])
    ok = np.abs(d) > 1e-12
    A, B, C, d = A[ok], B[ok], C[ok], d[ok]
    for s in range(0, len(P), 4096):
        x, y, z = px[s:s+4096], py[s:s+4096], pz[s:s+4096]
        l1 = ((B[:, 1] - C[:, 1]) * (x - C[:, 0]) + (C[:, 0] - B[:, 0]) * (y - C[:, 1])) / d
        l2 = ((C[:, 1] - A[:, 1]) * (x - C[:, 0]) + (A[:, 0] - C[:, 0]) * (y - C[:, 1])) / d
        l3 = 1 - l1 - l2
        hit = (l1 >= 0) & (l2 >= 0) & (l3 >= 0) & (l1 + l2 + l3 > 0)
        zz = l1 * A[:, 2] + l2 * B[:, 2] + l3 * C[:, 2]
        res[s:s+4096] = ((hit & (zz > z)).sum(1) % 2) == 1
    return res
g = np.stack(np.meshgrid(np.arange(nx), np.arange(ny), np.arange(nz), indexing='ij'), -1).reshape(-1, 3)
off = (np.arange(SS) + 0.5) / SS
grid = np.full(len(g), -1); occ = []
for name, tris in parts.items():
    if name.startswith('_') or not tris: continue
    T = np.array(tris); pv = V[np.unique(T)]
    vol = abs(np.einsum('ij,ij->i', V[T[:,0]], np.cross(V[T[:,1]], V[T[:,2]])).sum()) / 6
    cnt = np.zeros(len(g))
    sel = np.all((g + lo + 1 > pv.min(0) - 1e-6) & (g + lo < pv.max(0) + 1e-6), 1)
    gi = np.nonzero(sel)[0]
    for ox in off:
        for oy in off:
            for oz in off:
                P = (g[gi] + lo + [ox + 1e-4, oy + 2e-4, oz + 3e-4]).astype(float)
                cnt[gi] += inside(T, P)
    frac = cnt / SS ** 3
    thr = 0.3 if frac.max() >= 0.9 else 0.08  # тонкие детали (трубки, полосы) не теряем
    occ.append((vol, name, frac, thr))
occ.sort(key=lambda t: -t[0])
tot = np.zeros(len(g))
for vol, name, frac, thr in occ: tot += frac
filled = tot >= 0.3
for vol, name, frac, thr in occ: filled |= frac >= thr
for vol, name, frac, thr in occ:  # от больших к маленьким: деталь перекрашивает
    take = filled & (frac >= min(thr, 0.15))
    grid[take] = list(cols).index(name) if name in cols else 0
    print(name, int(take.sum()), file=sys.stderr)
names = list(cols)
pal = ['%02x%02x%02x' % cols[n] for n in names]
arr = grid.reshape(nx, ny, nz)
# z-y-x порядок как в Model.c, '.' пусто, буква = индекс палитры
s = ''.join('.' if arr[x, y, z] < 0 else chr(97 + arr[x, y, z]) for z in range(nz) for y in range(ny) for x in range(nx))
json.dump({'nx': int(nx), 'ny': int(ny), 'nz': int(nz), 'pal': pal, 'v': s}, open(out, 'w'))
print('size', nx, ny, nz, file=sys.stderr)
