"""pixlib — tiny pure-stdlib pixel-art toolkit for Chem-Factory asset generation.

No third-party dependencies (Pillow is NOT required): includes a PNG reader/writer
(zlib + struct), an RGBA canvas with crisp integer drawing primitives, and helpers
for nearest-neighbour scaling, cropping, outlining and tiling checks.
All drawing is deterministic and free of antialiasing.
"""
from __future__ import annotations

import math
import struct
import zlib

# ----------------------------------------------------------------------------
# colours
# ----------------------------------------------------------------------------

def rgba(c):
    """Normalise '#RRGGBB' / '#RRGGBBAA' / (r,g,b) / (r,g,b,a) -> (r,g,b,a)."""
    if isinstance(c, str):
        s = c.lstrip('#')
        if len(s) == 6:
            return (int(s[0:2], 16), int(s[2:4], 16), int(s[4:6], 16), 255)
        if len(s) == 8:
            return (int(s[0:2], 16), int(s[2:4], 16), int(s[4:6], 16), int(s[6:8], 16))
        raise ValueError('bad colour %r' % (c,))
    if len(c) == 3:
        return (c[0], c[1], c[2], 255)
    if len(c) == 4:
        return (c[0], c[1], c[2], c[3])
    raise ValueError('bad colour %r' % (c,))


def mix(c1, c2, t):
    """Linear blend of two colours (t=0 -> c1, t=1 -> c2). Used for gradients only."""
    a = rgba(c1)
    b = rgba(c2)
    return tuple(int(round(a[i] + (b[i] - a[i]) * t)) for i in range(4))


def with_alpha(c, alpha):
    r, g, b, _ = rgba(c)
    return (r, g, b, int(round(alpha)))


# ----------------------------------------------------------------------------
# PNG codec
# ----------------------------------------------------------------------------

def _chunk(tag, data):
    return struct.pack('>I', len(data)) + tag + data + struct.pack('>I', zlib.crc32(tag + data) & 0xFFFFFFFF)


def encode_png(w, h, rgba_bytes, opaque=False, level=9, adaptive=False):
    """Encode RGBA (or RGB when opaque) bytes as PNG. Returns bytes."""
    ctype = 2 if opaque else 6
    bpp = 3 if opaque else 4
    stride = w * bpp
    rows = []
    if opaque:
        src = rgba_bytes
        # strip alpha
        mv = memoryview(src)
        for y in range(h):
            base = y * w * 4
            row = bytearray(stride)
            # fast slice trick via bytes translate is not possible; use slicing
            r = mv[base:base + w * 4]
            row[0::3] = r[0::4]
            row[1::3] = r[1::4]
            row[2::3] = r[2::4]
            rows.append(bytes(row))
    else:
        rows = [bytes(rgba_bytes[y * stride:(y + 1) * stride]) for y in range(h)]
    raw = bytearray()
    if not adaptive:
        for row in rows:
            raw.append(0)
            raw += row
    else:
        prev = bytes(stride)
        for row in rows:
            # filter 2 (Up)
            up = bytes((row[i] - prev[i]) & 0xFF for i in range(stride))
            s_up = sum(b if b < 128 else 256 - b for b in up)
            s_none = sum(b if b < 128 else 256 - b for b in row)
            if s_up < s_none:
                raw.append(2)
                raw += up
            else:
                raw.append(0)
                raw += row
            prev = row
    ihdr = struct.pack('>IIBBBBB', w, h, 8, ctype, 0, 0, 0)
    return (b'\x89PNG\r\n\x1a\n' + _chunk(b'IHDR', ihdr)
            + _chunk(b'IDAT', zlib.compress(bytes(raw), level)) + _chunk(b'IEND', b''))


def decode_png(data):
    """Decode an 8-bit non-interlaced PNG (grey/RGB/palette/RGBA) -> (w, h, bytearray RGBA)."""
    if data[:8] != b'\x89PNG\r\n\x1a\n':
        raise ValueError('not a PNG')
    pos = 8
    idat = bytearray()
    plte = None
    trns = None
    w = h = bd = ct = None
    while pos < len(data):
        (length,) = struct.unpack('>I', data[pos:pos + 4])
        tag = data[pos + 4:pos + 8]
        body = data[pos + 8:pos + 8 + length]
        pos += 12 + length
        if tag == b'IHDR':
            w, h, bd, ct, _c, _f, il = struct.unpack('>IIBBBBB', body)
            if bd != 8 or il != 0:
                raise ValueError('unsupported PNG (bitdepth %d, interlace %d)' % (bd, il))
        elif tag == b'PLTE':
            plte = body
        elif tag == b'tRNS':
            trns = body
        elif tag == b'IDAT':
            idat += body
        elif tag == b'IEND':
            break
    ch = {0: 1, 2: 3, 3: 1, 4: 2, 6: 4}[ct]
    raw = zlib.decompress(bytes(idat))
    stride = w * ch
    out = bytearray(h * stride)
    prev = bytearray(stride)
    p = 0
    for y in range(h):
        f = raw[p]
        p += 1
        line = bytearray(raw[p:p + stride])
        p += stride
        if f == 1:
            for i in range(ch, stride):
                line[i] = (line[i] + line[i - ch]) & 0xFF
        elif f == 2:
            for i in range(stride):
                line[i] = (line[i] + prev[i]) & 0xFF
        elif f == 3:
            for i in range(stride):
                a = line[i - ch] if i >= ch else 0
                line[i] = (line[i] + ((a + prev[i]) >> 1)) & 0xFF
        elif f == 4:
            for i in range(stride):
                a = line[i - ch] if i >= ch else 0
                b = prev[i]
                c = prev[i - ch] if i >= ch else 0
                pa = abs(b - c)
                pb = abs(a - c)
                pc = abs(a + b - 2 * c)
                pr = a if (pa <= pb and pa <= pc) else (b if pb <= pc else c)
                line[i] = (line[i] + pr) & 0xFF
        elif f != 0:
            raise ValueError('bad PNG filter %d' % f)
        out[y * stride:(y + 1) * stride] = line
        prev = line
    # convert to RGBA
    if ct == 6:
        return w, h, out
    res = bytearray(w * h * 4)
    if ct == 2:
        res[0::4] = out[0::3]
        res[1::4] = out[1::3]
        res[2::4] = out[2::3]
        res[3::4] = b'\xff' * (w * h)
    elif ct == 0:
        res[0::4] = out
        res[1::4] = out
        res[2::4] = out
        res[3::4] = b'\xff' * (w * h)
    elif ct == 4:
        res[0::4] = out[0::2]
        res[1::4] = out[0::2]
        res[2::4] = out[0::2]
        res[3::4] = out[1::2]
    elif ct == 3:
        n = len(plte) // 3
        r = bytearray(w * h)
        g = bytearray(w * h)
        b = bytearray(w * h)
        a = bytearray(b'\xff' * (w * h))
        for i, idx in enumerate(out):
            r[i] = plte[idx * 3]
            g[i] = plte[idx * 3 + 1]
            b[i] = plte[idx * 3 + 2]
            if trns is not None and idx < len(trns):
                a[i] = trns[idx]
        res[0::4] = r
        res[1::4] = g
        res[2::4] = b
        res[3::4] = a
    return w, h, res


# ----------------------------------------------------------------------------
# canvas
# ----------------------------------------------------------------------------

class Canvas:
    __slots__ = ('w', 'h', 'data')

    def __init__(self, w, h, fill=None):
        self.w = w
        self.h = h
        if fill is None:
            self.data = bytearray(w * h * 4)
        else:
            r, g, b, a = rgba(fill)
            self.data = bytearray(bytes((r, g, b, a)) * (w * h))

    # -- pixel access -------------------------------------------------------
    def inside(self, x, y):
        return 0 <= x < self.w and 0 <= y < self.h

    def get(self, x, y):
        if not self.inside(x, y):
            return (0, 0, 0, 0)
        i = (y * self.w + x) * 4
        d = self.data
        return (d[i], d[i + 1], d[i + 2], d[i + 3])

    def alpha(self, x, y):
        if not self.inside(x, y):
            return 0
        return self.data[(y * self.w + x) * 4 + 3]

    def put(self, x, y, c, blend=False):
        """Set pixel (integer coords). Blends source-over when blend=True or alpha<255 with blend."""
        if not self.inside(x, y):
            return
        r, g, b, a = rgba(c) if not isinstance(c, tuple) or len(c) != 4 else c
        i = (y * self.w + x) * 4
        d = self.data
        if a == 255 or not blend:
            if a == 0 and not blend:
                # explicit erase
                d[i] = d[i + 1] = d[i + 2] = d[i + 3] = 0
                return
            d[i] = r
            d[i + 1] = g
            d[i + 2] = b
            d[i + 3] = a
            return
        if a == 0:
            return
        da = d[i + 3]
        if da == 0:
            d[i], d[i + 1], d[i + 2], d[i + 3] = r, g, b, a
            return
        sa = a / 255.0
        da_f = da / 255.0
        oa = sa + da_f * (1 - sa)
        d[i] = int(round((r * sa + d[i] * da_f * (1 - sa)) / oa))
        d[i + 1] = int(round((g * sa + d[i + 1] * da_f * (1 - sa)) / oa))
        d[i + 2] = int(round((b * sa + d[i + 2] * da_f * (1 - sa)) / oa))
        d[i + 3] = int(round(oa * 255))

    def blend(self, x, y, c):
        self.put(x, y, c if isinstance(c, tuple) and len(c) == 4 else rgba(c), blend=True)

    def erase(self, x, y):
        if self.inside(x, y):
            i = (y * self.w + x) * 4
            self.data[i] = self.data[i + 1] = self.data[i + 2] = self.data[i + 3] = 0

    # -- primitive shapes (inclusive-exclusive rects, pixel-centre sampled) ---
    def rect(self, x0, y0, x1, y1, c):
        """Filled rect covering [x0,x1) x [y0,y1)."""
        x0 = max(0, int(x0)); y0 = max(0, int(y0)); x1 = min(self.w, int(x1)); y1 = min(self.h, int(y1))
        if x1 <= x0 or y1 <= y0:
            return
        r, g, b, a = rgba(c) if not (isinstance(c, tuple) and len(c) == 4) else c
        row = bytes((r, g, b, a)) * (x1 - x0)
        d = self.data
        W = self.w
        for y in range(y0, y1):
            i = (y * W + x0) * 4
            d[i:i + (x1 - x0) * 4] = row

    def rect_blend(self, x0, y0, x1, y1, c):
        for y in range(int(y0), int(y1)):
            for x in range(int(x0), int(x1)):
                if self.inside(x, y):
                    self.blend(x, y, c)

    def frame(self, x0, y0, x1, y1, c):
        """1px outline of rect [x0,x1) x [y0,y1)."""
        self.rect(x0, y0, x1, y0 + 1, c)
        self.rect(x0, y1 - 1, x1, y1, c)
        self.rect(x0, y0, x0 + 1, y1, c)
        self.rect(x1 - 1, y0, x1, y1, c)

    def ellipse(self, cx, cy, rx, ry, c):
        """Filled axis-aligned ellipse (pixel-centre test)."""
        if rx <= 0 or ry <= 0:
            return
        r, g, b, a = rgba(c) if not (isinstance(c, tuple) and len(c) == 4) else c
        for y in range(max(0, int(math.floor(cy - ry))), min(self.h, int(math.ceil(cy + ry)) + 1)):
            dy = (y + 0.5 - cy) / ry
            if abs(dy) >= 1:
                continue
            half = rx * math.sqrt(1 - dy * dy)
            x0 = int(math.ceil(cx - half - 0.5))
            x1 = int(math.floor(cx + half - 0.5)) + 1
            x0 = max(0, x0); x1 = min(self.w, x1)
            if x1 <= x0:
                continue
            row = bytes((r, g, b, a)) * (x1 - x0)
            i = (y * self.w + x0) * 4
            self.data[i:i + (x1 - x0) * 4] = row

    def ellipse_ring(self, cx, cy, rx, ry, thick, c, angle=None):
        """Elliptical ring of given thickness. Optional angle range (radians, 0=right, pi/2=down)."""
        if rx <= 0 or ry <= 0:
            return
        ix, iy = rx - thick, ry - thick
        for y in range(max(0, int(math.floor(cy - ry))), min(self.h, int(math.ceil(cy + ry)) + 1)):
            for x in range(max(0, int(math.floor(cx - rx))), min(self.w, int(math.ceil(cx + rx)) + 1)):
                px, py = x + 0.5 - cx, y + 0.5 - cy
                o = (px / rx) ** 2 + (py / ry) ** 2
                if o > 1.0:
                    continue
                if ix > 0 and iy > 0 and (px / ix) ** 2 + (py / iy) ** 2 < 1.0:
                    continue
                if angle is not None and not (angle[0] <= math.atan2(py, px) <= angle[1]):
                    continue
                self.put(x, y, c)

    def circle(self, cx, cy, r, c):
        self.ellipse(cx, cy, r, r, c)

    def line(self, x0, y0, x1, y1, c, thick=1):
        """Bresenham line. thick=1 draws 1px pixels, thick>1 draws square brush."""
        x0 = int(x0); y0 = int(y0); x1 = int(x1); y1 = int(y1)
        dx = abs(x1 - x0); dy = -abs(y1 - y0)
        sx = 1 if x0 < x1 else -1
        sy = 1 if y0 < y1 else -1
        err = dx + dy
        off = (thick - 1) // 2
        while True:
            if thick <= 1:
                self.put(x0, y0, c)
            else:
                self.rect(x0 - off, y0 - off, x0 - off + thick, y0 - off + thick, c)
            if x0 == x1 and y0 == y1:
                break
            e2 = 2 * err
            if e2 >= dy:
                err += dy
                x0 += sx
            if e2 <= dx:
                err += dx
                y0 += sy

    def poly(self, pts, c):
        """Scanline polygon fill (pixel centres). pts = [(x,y), ...]."""
        ys = [p[1] for p in pts]
        y0 = max(0, int(math.floor(min(ys))))
        y1 = min(self.h - 1, int(math.ceil(max(ys))))
        n = len(pts)
        for y in range(y0, y1 + 1):
            yc = y + 0.5
            xs = []
            for i in range(n):
                xa, ya = pts[i]
                xb, yb = pts[(i + 1) % n]
                if (ya <= yc < yb) or (yb <= yc < ya):
                    xs.append(xa + (yc - ya) * (xb - xa) / (yb - ya))
            xs.sort()
            for i in range(0, len(xs) - 1, 2):
                xa = int(math.ceil(xs[i] - 0.5))
                xb = int(math.floor(xs[i + 1] - 0.5))
                for x in range(xa, xb + 1):
                    self.put(x, y, c)

    # -- composition ----------------------------------------------------------
    def blit(self, src, dx, dy, blend=True):
        """Copy src onto self at (dx,dy). Opaque pixels overwrite; partial alpha blends if blend."""
        for y in range(src.h):
            ty = dy + y
            if ty < 0 or ty >= self.h:
                continue
            for x in range(src.w):
                tx = dx + x
                if tx < 0 or tx >= self.w:
                    continue
                r, g, b, a = src.get(x, y)
                if a == 0:
                    continue
                if a == 255 or not blend:
                    self.put(tx, ty, (r, g, b, a))
                else:
                    self.blend(tx, ty, (r, g, b, a))

    def crop(self, x0, y0, x1, y1):
        out = Canvas(x1 - x0, y1 - y0)
        for y in range(y1 - y0):
            sy = y0 + y
            if 0 <= sy < self.h:
                for x in range(x1 - x0):
                    sx = x0 + x
                    if 0 <= sx < self.w:
                        out.put(x, y, self.get(sx, sy))
        return out

    def scaled(self, k):
        """Nearest-neighbour integer upscale."""
        out = Canvas(self.w * k, self.h * k)
        for y in range(self.h):
            row = bytearray()
            for x in range(self.w):
                row += bytes(self.get(x, y)) * k
            for j in range(k):
                out.data[(y * k + j) * out.w * 4:(y * k + j + 1) * out.w * 4] = row
        return out

    def resized(self, nw, nh):
        """Nearest-neighbour resize (source sampled at pixel centres)."""
        out = Canvas(nw, nh)
        for y in range(nh):
            sy = min(self.h - 1, (y * self.h) // nh)
            for x in range(nw):
                sx = min(self.w - 1, (x * self.w) // nw)
                out.put(x, y, self.get(sx, sy))
        return out

    def flipped_h(self):
        out = Canvas(self.w, self.h)
        for y in range(self.h):
            for x in range(self.w):
                out.put(self.w - 1 - x, y, self.get(x, y))
        return out

    def outline(self, c=None, diag=False):
        """Add a 1px outline around opaque pixels (outside silhouette). Returns new canvas."""
        c = rgba(c) if c is not None else (0x24, 0x1A, 0x14, 255)
        out = Canvas(self.w, self.h)
        out.data[:] = self.data
        neigh = [(1, 0), (-1, 0), (0, 1), (0, -1)] + ([(1, 1), (-1, -1), (1, -1), (-1, 1)] if diag else [])
        for y in range(self.h):
            for x in range(self.w):
                if self.alpha(x, y) != 0:
                    continue
                for dx, dy in neigh:
                    nx, ny = x + dx, y + dy
                    if self.inside(nx, ny) and self.alpha(nx, ny) >= 128:
                        out.put(x, y, c)
                        break
        return out

    def bbox(self, min_alpha=1):
        xs0, ys0, xs1, ys1 = self.w, self.h, -1, -1
        for y in range(self.h):
            for x in range(self.w):
                if self.alpha(x, y) >= min_alpha:
                    if x < xs0: xs0 = x
                    if x > xs1: xs1 = x
                    if y < ys0: ys0 = y
                    if y > ys1: ys1 = y
        if xs1 < 0:
            return None
        return (xs0, ys0, xs1 + 1, ys1 + 1)

    def colors_used(self):
        s = set()
        d = self.data
        for i in range(0, len(d), 4):
            if d[i + 3]:
                s.add((d[i], d[i + 1], d[i + 2], d[i + 3]))
        return s

    # -- io -------------------------------------------------------------------
    def save(self, path, opaque=False, adaptive=False, level=9):
        import os
        os.makedirs(os.path.dirname(path), exist_ok=True)
        data = encode_png(self.w, self.h, self.data, opaque=opaque, level=level, adaptive=adaptive)
        with open(path, 'wb') as f:
            f.write(data)
        return len(data)

    @staticmethod
    def load(path):
        with open(path, 'rb') as f:
            w, h, data = decode_png(f.read())
        cv = Canvas(w, h)
        cv.data[:] = data
        return cv


# ----------------------------------------------------------------------------
# tiling helper (for verification)
# ----------------------------------------------------------------------------

def seam_score(cv, axis, bg=None):
    """Mean absolute colour difference across the wrap seam (lower = smoother).
    Compares the last col/row to the first col/row (using RGB of opaque pixels)."""
    w, h, d = cv.w, cv.h, cv.data
    total = 0
    n = 0
    if axis == 'x':
        for y in range(h):
            a = (y * w + (w - 1)) * 4
            b = (y * w + 0) * 4
            if bg is not None and (d[a + 3] == 0 or d[b + 3] == 0):
                continue
            total += abs(d[a] - d[b]) + abs(d[a + 1] - d[b + 1]) + abs(d[a + 2] - d[b + 2])
            n += 1
    else:
        for x in range(w):
            a = ((h - 1) * w + x) * 4
            b = (0 * w + x) * 4
            if bg is not None and (d[a + 3] == 0 or d[b + 3] == 0):
                continue
            total += abs(d[a] - d[b]) + abs(d[a + 1] - d[b + 1]) + abs(d[a + 2] - d[b + 2])
            n += 1
    return total / max(1, n)


def hash01(seed, i=0):
    """Deterministic small hash -> float in [0,1)."""
    x = (seed * 2654435761 + i * 40503 + 0x9E3779B9) & 0xFFFFFFFF
    x ^= x >> 15
    x = (x * 2246822519) & 0xFFFFFFFF
    x ^= x >> 13
    x = (x * 3266489917) & 0xFFFFFFFF
    x ^= x >> 16
    return x / 4294967296.0


def hash_int(seed, i, lo, hi):
    return lo + int(hash01(seed, i) * (hi - lo + 1))
