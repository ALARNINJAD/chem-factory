"""Chunky 4x6 (5-wide M/N/W) pixel caps font + seeded 10x10 logo grids (manifest §4)."""
from __future__ import annotations

# each glyph: list of rows, '#' = ink, '.' = empty; variable width
GLYPHS = {
    'A': ['.##.', '#..#', '#..#', '####', '#..#', '#..#'],
    'B': ['###.', '#..#', '###.', '#..#', '#..#', '###.'],
    'C': ['.###', '#...', '#...', '#...', '#...', '.###'],
    'D': ['###.', '#..#', '#..#', '#..#', '#..#', '###.'],
    'E': ['####', '#...', '###.', '#...', '#...', '####'],
    'F': ['####', '#...', '###.', '#...', '#...', '#...'],
    'G': ['.###', '#...', '#...', '#.##', '#..#', '.###'],
    'H': ['#..#', '#..#', '####', '#..#', '#..#', '#..#'],
    'I': ['###', '.#.', '.#.', '.#.', '.#.', '###'],
    'J': ['..##', '...#', '...#', '...#', '#..#', '.##.'],
    'K': ['#..#', '#..#', '###.', '#.#.', '#..#', '#..#'],
    'L': ['#...', '#...', '#...', '#...', '#...', '####'],
    'M': ['#...#', '##.##', '#.#.#', '#...#', '#...#', '#...#'],
    'N': ['#...#', '##..#', '#.#.#', '#..##', '#...#', '#...#'],
    'O': ['.##.', '#..#', '#..#', '#..#', '#..#', '.##.'],
    'P': ['###.', '#..#', '#..#', '###.', '#...', '#...'],
    'Q': ['.##.', '#..#', '#..#', '#..#', '#.#.', '.##.'],
    'R': ['###.', '#..#', '#..#', '###.', '#.#.', '#..#'],
    'S': ['.###', '#...', '.##.', '...#', '...#', '###.'],
    'T': ['####', '.##.', '.##.', '.##.', '.##.', '.##.'],
    'U': ['#..#', '#..#', '#..#', '#..#', '#..#', '.##.'],
    'V': ['#...#', '#...#', '#...#', '.#.#.', '.#.#.', '..#..'],
    'W': ['#...#', '#...#', '#...#', '#.#.#', '##.##', '#...#'],
    'X': ['#..#', '#..#', '.##.', '.##.', '#..#', '#..#'],
    'Y': ['#..#', '#..#', '.##.', '.##.', '.##.', '.##.'],
    'Z': ['####', '...#', '.##.', '#...', '#...', '####'],
    '0': ['.##.', '#..#', '#.##', '##.#', '#..#', '.##.'],
    '1': ['.#.', '##.', '.#.', '.#.', '.#.', '###'],
    '2': ['###.', '...#', '..#.', '.#..', '#...', '####'],
    '3': ['###.', '...#', '.##.', '...#', '...#', '###.'],
    '4': ['#..#', '#..#', '####', '...#', '...#', '...#'],
    '5': ['####', '#...', '###.', '...#', '...#', '###.'],
    '6': ['.##.', '#...', '###.', '#..#', '#..#', '.##.'],
    '7': ['####', '...#', '..#.', '.#..', '.#..', '.#..'],
    '8': ['.##.', '#..#', '.##.', '#..#', '#..#', '.##.'],
    '9': ['.##.', '#..#', '#..#', '.###', '...#', '.##.'],
    '!': ['#', '#', '#', '#', '.', '#'],
    '?': ['###.', '...#', '..#.', '.#..', '....', '.#..'],
    '.': ['.', '.', '.', '.', '.', '#'],
    '-': ['...', '...', '###', '...', '...', '...'],
    '+': ['...', '...', '.#.', '###', '.#.', '...'],
    '/': ['..#', '..#', '.#.', '#..', '#..', '#..'],
    ':': ['.', '#', '.', '.', '#', '.'],
    "'": ['#', '#', '.', '.', '.', '.'],
    ' ': ['.', '.', '.', '.', '.', '.'],
}


def text_mask(text, gap=1, space=3):
    """Return list of (col_index, row_index) ink cells for a text line, plus (width_cols, 6)."""
    cells = []
    x = 0
    for i, ch in enumerate(text.upper()):
        g = GLYPHS.get(ch, GLYPHS['?'])
        w = len(g[0])
        if ch == ' ':
            x += space
            continue
        for ry, row in enumerate(g):
            for rx, c in enumerate(row):
                if c == '#':
                    cells.append((x + rx, ry))
        x += w + (gap if i < len(text) - 1 else 0)
    return cells, x


def text_width(text, scale=1, gap=1, space=3):
    return text_mask(text, gap, space)[1] * scale


def draw_text(cv, text, x, y, color, scale=1, gap=1, space=3, mask=None, clip=None):
    """Draw text with top-left at (x,y). Returns (ink_w, ink_h) in px."""
    cells, wcols = text_mask(text, gap, space) if mask is None else mask
    for (cx, cy) in cells:
        for sy in range(scale):
            for sx in range(scale):
                px, py = x + cx * scale + sx, y + cy * scale + sy
                if clip is not None:
                    x0, y0, x1, y1 = clip
                    if not (x0 <= px < x1 and y0 <= py < y1):
                        continue
                cv.put(px, py, color)
    return wcols * scale, 6 * scale


def draw_text_outlined(cv, text, x, y, fill, outline, scale=1, gap=1, space=3,
                       shadow=None, shadow_off=(1, 1), highlight=None, shade=None):
    """Draw pixel text with 1px (scaled) outline, optional drop shadow and top/bottom bevel."""
    cells, wcols = text_mask(text, gap, space)
    ink = set(cells)

    def put(cxv, cyv, col):
        for sy in range(scale):
            for sx in range(scale):
                cv.put(x + cxv * scale + sx, y + cyv * scale + sy, col)

    # drop shadow (offset by 1 glyph-pixel)
    if shadow is not None:
        for (cx, cy) in cells:
            put(cx + shadow_off[0], cy + shadow_off[1], shadow)
    # outline (8-neighbourhood in glyph-cell space, 1 cell thick -> 1 glyph px after scale)
    for (cx, cy) in cells:
        for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            if (cx + dx, cy + dy) not in ink:
                put(cx + dx, cy + dy, outline)
    # fill with optional bevel colours (top edge highlight, bottom/right edge shade)
    for (cx, cy) in cells:
        col = fill
        if highlight is not None and (cy - 1, cx) not in ink and (cx, cy) < (10 ** 9, 10 ** 9):
            # top-most cell in its column-run
            if (cx, cy - 1) not in ink:
                col = highlight
        if col == fill and shade is not None and (cx, cy + 1) not in ink:
            col = shade
        put(cx, cy, col)
    return wcols * scale, 6 * scale


# ----------------------------------------------------------------------------
# Seeded 10x10 logo grids (ASSET-MANIFEST.md §4)
# ----------------------------------------------------------------------------

SEEDED_LOGOS = {
    'water': (
        {'B': '#1E5FA8', 'D': '#2A7BC9', 'W': '#38B6FF', 'L': '#9FE3FF'},
        ['BBBBBBBBBB', 'BBBBBWLBBB', 'BBBBWWLBBB', 'BBBBWWWLBB', 'BBBWWLWWBB',
         'BBBWLWWWBB', 'BBBWLWWWBB', 'BBBBWWWWBB', 'BBBBBWWBBB', 'BBBBBBBBBB']),
    'dirt': (
        {'B': '#2A1C12', 'A': '#8B5A2B', 'D': '#5E3B1F', 'S': '#D9A066', 'G': '#7FBF5A'},
        ['BBBBBBBBBB', 'BBBBGGBBBB', 'BBBBGGBBBB', 'BBBAAAAABB', 'BBAAAAAABB',
         'BAAASAAAAB', 'BASAAAADAB', 'BAAADAAASB', 'BDAAADDDDB', 'BBBBBBBBBB']),
    'weed_seed': (
        {'B': '#3A2E1C', 'S': '#D9B36A', 'L': '#F5E3B0', 'D': '#8A6A34'},
        ['BBBBBBBBBB', 'BBBBSSSBBB', 'BBBSSSSSBB', 'BBSSLSSSSB', 'BBSSLLSSSB',
         'BBSDSLSSSB', 'BBSDSSSSSB', 'BBBBSSSSBB', 'BBBBBSSBBB', 'BBBBBBBBBB']),
    'warm_air': (
        {'B': '#245A73', 'W': '#EAF7FF', 'C': '#9FE3FF', 'A': '#FFB86B'},
        ['BBBBBBBBBB', 'BBWWWWWBBB', 'BBBBBBCWBB', 'BBBBBCWBBB', 'BWWWWWWBBB',
         'BCCCCCCBBB', 'BBBAWWWBBB', 'BBBBBBWWBB', 'BBBBBBCWBB', 'BBBBBBBBBB']),
    'paper': (
        {'B': '#3F4A5A', 'P': '#F2DFB8', 'D': '#B89B6A', 'L': '#FFF6DC'},
        ['BBBBBBBBBB', 'BBPPPPPPPB', 'BBPDDDDPPB', 'BBPPPPPPPB', 'BBPDDDDDPB',
         'BBPPPPPPPB', 'BBPDDDPPLB', 'BBPPPPPPPB', 'BBPPPPPLLB', 'BBBBBBBBBB']),
    'planted_weed': (
        {'B': '#2A1C12', 'G': '#5E8C4A', 'L': '#8FC46B', 'T': '#B5651D', 'S': '#8F4E1A'},
        ['BBBBBBBBBB', 'BBBBGGBBBB', 'BBBGGLGGBB', 'BBBBBGBBBB', 'BBBTTTTBBB',
         'BBTTTTTSBB', 'BBTTTTTSBB', 'BBTTTTTSBB', 'BBBTTTSBBB', 'BBBBBBBBBB']),
    'weed': (
        {'B': '#1F3A22', 'G': '#5E8C4A', 'L': '#8FC46B', 'D': '#3F6B34'},
        ['BBBBBBBBBB', 'BBBBGGBBBB', 'BBBGGLGGBB', 'BBBGLLGGBB', 'BBGGLGLGGB',
         'BBGLLGDGGB', 'BBGGLGDGGB', 'BBBGLGDGBB', 'BBBBGGDBBB', 'BBBBBGGBBB']),
    'dried_weed': (
        {'B': '#2E2016', 'A': '#C98F3A', 'L': '#E8B95C', 'R': '#A0522D', 'S': '#5E3B1F'},
        ['BBBBBBBBBB', 'BBAALAAABB', 'BBAALAARBB', 'BBBAALARBB', 'BBAALARABB',
         'BBBAARABBB', 'BBBBRARBBB', 'BBBBRRRRBB', 'BBBBBSBBBB', 'BBBBBBBBBB']),
    'weed_cigarette': (
        {'B': '#2B2A4A', 'G': '#9AA0B5', 'A': '#FFB020', 'E': '#FF7A2F', 'W': '#F2EFE6', 'S': '#B9B4A6', 'T': '#A97142'},
        ['BBBBBGBBBB', 'BBBBGGBBBB', 'BBBGBBBBBB', 'BBBGBBBBBB', 'BBBBBBBBBB',
         'BAEWWWWTBB', 'BAEWWWWTBB', 'BEESSSSTBB', 'BEESSSSTBB', 'BBBBBBBBBB']),
}

# '?' sigil for unknown/legacy container (dark backing, parchment glyph)
UNKNOWN_LOGO = (
    {'B': '#3A2214', 'Q': '#F2DFB8', 'A': '#E08A2C'},
    ['BBBBBBBBBB', 'BBBQQQQBBB', 'BBQQBBQQBB', 'BBBBBBQQBB', 'BBBBQQBBBB',
     'BBBQQBBBBB', 'BBBQQBBBBB', 'BBBBBBBBBB', 'BBBQQBBBBB', 'BBBBBBBBBB'])


def stamp_logo(cv, logo, x, y):
    """Blit a 10x10 logo 1:1 at (x,y)."""
    palette, grid = logo
    for gy, row in enumerate(grid):
        for gx, ch in enumerate(row):
            cv.put(x + gx, y + gy, palette[ch])
