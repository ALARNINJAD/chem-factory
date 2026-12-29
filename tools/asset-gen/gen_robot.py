"""P0 robot-sheet.png (256x128, 8 cols x 4 rows of 32x32 frames).

Row 0: idle (cols 0-3: blink / antenna bob) + pickup (cols 4-7: reach, grab, lift, hold overhead)
Row 1: walk empty (8-frame waddle, contact poses at 0 and 4)
Row 2: walk carrying crate overhead (crate 16x14 at frame-local (8,6) with +/-1 px bob)
Row 3: place (lower, release, stand, look) + celebrate (hop, wave, antenna sparkle, idle0)

Anchor: bottom-centre (16, 30); visible robot ~18x22 px (plus antenna).
Palette: #F2DFB8 cream, #F2B33D brass, #B8791A brass shade, #6B4426 boots,
#38B6FF eye, #E08A2C antenna, #241A14 outline, #FFE08A glints.
"""
from __future__ import annotations

import math

from pixlib import Canvas
from gen_props import rrect, OUT

CREAM = '#F2DFB8'
CREAM_SH = '#D9C294'
BRASS = '#F2B33D'
BRASS_SH = '#B8791A'
BOOT = '#6B4426'
BOOT_HI = '#8C5A2E'
CYAN = '#38B6FF'
CYAN_HI = '#BFF3FF'
AMBER = '#E08A2C'
GLINT = '#FFE08A'
CRATE_D = '#6B4426'
CRATE_L = '#8C5A2E'
CRATE_HI = '#A97142'

F = 32  # frame size


def _crate(cv, x, y):
    """16x14 wooden crate with 1px outline, top-left at (x,y)."""
    w, h = 16, 14
    # dark border
    cv.rect(x, y, x + w, y + h, OUT)
    # top face
    cv.rect(x + 1, y + 1, x + w - 1, y + 5, CRATE_L)
    cv.rect(x + 1, y + 1, x + w - 1, y + 2, CRATE_HI)
    cv.rect(x + 1, y + 4, x + w - 1, y + 5, CRATE_D)
    # front face
    cv.rect(x + 1, y + 5, x + w - 1, y + h - 1, CRATE_L)
    # plank seams
    for sx in (x + 5, x + 10):
        cv.rect(sx, y + 6, sx + 1, y + h - 1, CRATE_D)
    # bottom shade + left light
    cv.rect(x + 1, y + h - 2, x + w - 1, y + h - 1, CRATE_D)
    cv.rect(x + 1, y + 5, x + 2, y + h - 2, CRATE_HI)
    # brass corner caps + clasp
    for bx in (x + 2, x + 12):
        cv.rect(bx, y + 6, bx + 2, y + 8, BRASS)
        cv.put(bx, y + 6, GLINT)
        cv.put(bx + 1, y + 7, BRASS_SH)
    cv.rect(x + 7, y + 6, x + 9, y + 8, BRASS)
    cv.put(x + 7, y + 6, GLINT)
    # crate body outline is not re-added here (frame outline runs afterwards)


def _legs(cv, all_dy=0, foot_l=(-1, 0), foot_r=(1, 0), hip_top=24):
    """Two stubby legs + boots. foot=(dx, lift)."""
    for leg_x, (fdx, flift) in ((11, foot_l), (18, foot_r)):
        boot_top = 27 + all_dy - flift
        leg_top = hip_top + all_dy
        # leg (brass) slanted toward the foot by 1px on the lower part
        for y in range(leg_top, boot_top):
            off = fdx if y >= leg_top + 2 else 0
            x = leg_x + off
            cv.put(x, y, BRASS)
            cv.put(x + 1, y, BRASS)
            cv.put(x + 2, y, BRASS_SH)
        # boot
        bx = leg_x - 1 + fdx
        cv.rect(bx, boot_top, bx + 5, boot_top + 3, BOOT)
        cv.rect(bx, boot_top, bx + 5, boot_top + 1, BOOT_HI)
        cv.rect(bx + 1, boot_top + 1, bx + 4, boot_top + 2, BOOT)
        # brass buckle
        cv.put(bx + 2, boot_top + 1, BRASS)
        # sole shade
        cv.rect(bx, boot_top + 2, bx + 5, boot_top + 3, '#3A2214')


def _body(cv, body_dx=0, body_dy=0, all_dy=0):
    bx = 10 + body_dx
    by = 18 + body_dy + all_dy
    rrect(cv, bx, by, bx + 12, by + 8, 1.6, BRASS)
    # top highlight glint
    cv.rect(bx + 3, by, bx + 8, by + 1, GLINT)
    # bottom + right shade
    cv.rect(bx + 2, by + 7, bx + 11, by + 8, BRASS_SH)
    cv.rect(bx + 11, by + 2, bx + 12, by + 7, BRASS_SH)
    cv.rect(bx + 10, by + 1, bx + 11, by + 2, BRASS_SH)
    # cream chest plate with brass bolt
    rrect(cv, bx + 3, by + 2, bx + 9, by + 6, 1.0, CREAM)
    cv.rect(bx + 4, by + 5, bx + 8, by + 6, CREAM_SH)
    cv.put(bx + 5, by + 3, BRASS_SH); cv.put(bx + 6, by + 3, BRASS_SH)
    cv.put(bx + 5, by + 4, BRASS); cv.put(bx + 6, by + 4, BRASS_SH)


def _arms(cv, body_dx=0, body_dy=0, all_dy=0, arm_l_dy=0, arm_r_dy=0,
          arm_l_raise=False, arm_r_raise=False):
    # ---------- left arm (viewer left) ----------
    if arm_l_raise:
        ax = 5 + body_dx
        ay = 12 + body_dy + all_dy + arm_l_dy
        cv.rect(ax, ay, ax + 3, ay + 8, BRASS)
        cv.rect(ax + 2, ay + 2, ax + 3, ay + 8, BRASS_SH)
        cv.rect(ax, ay, ax + 3, ay + 2, CREAM)            # hand up top
        cv.put(ax, ay, '#FFF0D0')
    else:
        ax = 7 + body_dx
        ay = 19 + body_dy + all_dy + arm_l_dy
        cv.rect(ax, ay, ax + 3, ay + 6, BRASS)
        cv.rect(ax + 2, ay + 1, ax + 3, ay + 5, BRASS_SH)
        cv.rect(ax, ay, ax + 2, ay + 1, GLINT)
        cv.rect(ax, ay + 4, ax + 3, ay + 6, CREAM)        # hand
        cv.put(ax, ay + 5, CREAM_SH); cv.put(ax + 1, ay + 5, CREAM_SH)
    # ---------- right arm (viewer right) ----------
    if arm_r_raise:
        ax = 24 + body_dx
        ay = 12 + body_dy + all_dy + arm_r_dy
        cv.rect(ax, ay, ax + 3, ay + 8, BRASS)
        cv.rect(ax + 2, ay + 2, ax + 3, ay + 8, BRASS_SH)
        cv.rect(ax, ay, ax + 3, ay + 2, CREAM)
        cv.put(ax, ay, '#FFF0D0')
    else:
        ax = 22 + body_dx
        ay = 19 + body_dy + all_dy + arm_r_dy
        cv.rect(ax, ay, ax + 3, ay + 6, BRASS)
        cv.rect(ax + 2, ay, ax + 3, ay + 5, BRASS_SH)
        cv.rect(ax, ay, ax + 2, ay + 1, GLINT)
        cv.rect(ax, ay + 4, ax + 3, ay + 6, CREAM)
        cv.put(ax, ay + 5, CREAM_SH); cv.put(ax + 1, ay + 5, CREAM_SH)


def _head(cv, head_dx=0, head_dy=0, eye='open', eye_dx=0, ant_dy=0):
    x0 = 9 + head_dx
    y0 = 9 + head_dy
    # skull (cream)
    rrect(cv, x0, y0, x0 + 14, y0 + 8, 2.6, CREAM)
    # brass helmet cap (top 2 rows of existing skull pixels)
    for yy in (y0, y0 + 1):
        for xx in range(x0, x0 + 14):
            if cv.alpha(xx, yy) != 0:
                cv.put(xx, yy, BRASS if yy == y0 else BRASS)
    cv.put(x0 + 3, y0, GLINT); cv.put(x0 + 4, y0, GLINT); cv.put(x0 + 5, y0, GLINT)
    for xx in range(x0 + 9, x0 + 13):
        if cv.alpha(xx, y0 + 1) != 0:
            cv.put(xx, y0 + 1, BRASS_SH)
    # chin shade
    for xx in range(x0, x0 + 14):
        if cv.alpha(xx, y0 + 7) != 0:
            cv.put(xx, y0 + 7, CREAM_SH)
    # ear bolts
    for ex in (x0 - 2, x0 + 14):
        cv.rect(ex, y0 + 3, ex + 2, y0 + 6, BRASS_SH)
        cv.put(ex, y0 + 3, BRASS)
    # visor (dark) 12x4
    rrect(cv, x0 + 1, y0 + 2, x0 + 13, y0 + 6, 1.2, OUT)
    cv.rect(x0 + 3, y0 + 2, x0 + 11, y0 + 3, '#3A2214')
    # eyes
    if eye == 'open':
        cv.rect(x0 + 2 + eye_dx, y0 + 3, x0 + 5 + eye_dx, y0 + 5, CYAN)
        cv.rect(x0 + 9 + eye_dx, y0 + 3, x0 + 12 + eye_dx, y0 + 5, CYAN)
        cv.put(x0 + 2 + eye_dx, y0 + 3, CYAN_HI)
        cv.put(x0 + 9 + eye_dx, y0 + 3, CYAN_HI)
        # lower eye shade
        cv.put(x0 + 4 + eye_dx, y0 + 4, '#1E8FCC'); cv.put(x0 + 11 + eye_dx, y0 + 4, '#1E8FCC')
    elif eye == 'blink':
        cv.rect(x0 + 2 + eye_dx, y0 + 4, x0 + 5 + eye_dx, y0 + 5, CYAN)
        cv.rect(x0 + 9 + eye_dx, y0 + 4, x0 + 12 + eye_dx, y0 + 5, CYAN)
        cv.put(x0 + 2 + eye_dx, y0 + 4, CYAN_HI); cv.put(x0 + 9 + eye_dx, y0 + 4, CYAN_HI)
    elif eye == 'happy':
        # ^ shaped smiling eyes
        for ex in (x0 + 2 + eye_dx, x0 + 9 + eye_dx):
            cv.rect(ex + 1, y0 + 3, ex + 2, y0 + 4, CYAN)
            cv.rect(ex, y0 + 4, ex + 3, y0 + 5, CYAN)
            cv.put(ex + 1, y0 + 3, CYAN_HI); cv.put(ex, y0 + 4, CYAN_HI)
    # antenna: stem + amber ball
    cx = x0 + 7.0
    cy = y0 - 4.5 + ant_dy
    cv.rect(x0 + 6, int(round(cy + 1)), x0 + 8, y0 + 1, BRASS_SH)
    cv.put(x0 + 6, int(round(cy + 1)), BRASS)
    cv.ellipse(cx, cy, 2.0, 2.0, AMBER)
    cv.put(int(cx) - 1, int(round(cy)) - 1, GLINT)
    cv.put(int(cx), int(round(cy)) - 2, GLINT)


def _star(cv, cx, cy, r=2, core='#FFF3B0', arm=GLINT):
    """Small pixel sparkle."""
    cv.put(cx, cy, core)
    for k in range(1, r + 1):
        col = arm if k > 1 else core
        cv.put(cx - k, cy, col); cv.put(cx + k, cy, col)
        cv.put(cx, cy - k, col); cv.put(cx, cy + k, col)
    cv.put(cx - 1, cy - 1, arm); cv.put(cx + 1, cy + 1, arm)
    cv.put(cx + 1, cy - 1, arm); cv.put(cx - 1, cy + 1, arm)


def _frame(draw_fn):
    """Draw on a fresh 32x32 canvas, outline with Night Walnut, return outlined frame."""
    local = Canvas(F, F)
    draw_fn(local)
    return local.outline(OUT)


def _robot(local, **kw):
    """Full standing robot (legs -> body -> arms -> head)."""
    all_dy = kw.get('all_dy', 0)
    _legs(local, all_dy=all_dy, foot_l=kw.get('foot_l', (-1, 0)), foot_r=kw.get('foot_r', (1, 0)))
    _body(local, kw.get('body_dx', 0), kw.get('body_dy', 0), all_dy)
    _arms(local, kw.get('body_dx', 0), kw.get('body_dy', 0), all_dy,
          kw.get('arm_l_dy', 0), kw.get('arm_r_dy', 0),
          kw.get('arm_l_raise', False), kw.get('arm_r_raise', False))
    _head(local, kw.get('head_dx', 0), kw.get('body_dy', 0) + all_dy + kw.get('head_dy', 0),
          kw.get('eye', 'open'), kw.get('eye_dx', 0), kw.get('ant_dy', 0))


def _carry(local, crate_top, foot_l=(-1, 0), foot_r=(1, 0), body_dx=0, body_dy=0, all_dy=0,
           ant_dy=0, sparkle=False):
    """Robot carrying the 16x14 crate overhead at frame-local x=8, y=crate_top."""
    _legs(local, all_dy=all_dy, foot_l=foot_l, foot_r=foot_r)
    _body(local, body_dx, body_dy, all_dy)
    # raised arms hugging the crate from the sides (hands at the crate's lower corners)
    hand_top = crate_top + 12
    for ax in (5 + body_dx, 24 + body_dx):
        cv_top = max(12, hand_top)
        local.rect(ax, cv_top, ax + 3, 28 + all_dy, BRASS)
        local.rect(ax + 2, cv_top + 2, ax + 3, 28 + all_dy, BRASS_SH)
        local.rect(ax, cv_top, ax + 3, cv_top + 2, CREAM)
        local.put(ax, cv_top, '#FFF0D0')
    _crate(local, 8, crate_top)
    if sparkle:
        _star(local, 27, crate_top - 2, 1)
        _star(local, 4, crate_top + 2, 1)


# ----------------------------------------------------------------------------
# row builders
# ----------------------------------------------------------------------------

def _idle_frame(k):
    if k == 0:
        return _frame(lambda c: _robot(c))
    if k == 1:
        return _frame(lambda c: _robot(c, ant_dy=-1))
    if k == 2:
        return _frame(lambda c: _robot(c, eye='blink'))
    return _frame(lambda c: _robot(c, ant_dy=1))


def _pickup_frame(k):
    if k == 0:      # reach up (no crate yet)
        return _frame(lambda c: _robot(c, arm_l_raise=True, arm_r_raise=True, ant_dy=-1))
    if k == 1:      # grab: crate at chest/belly height
        return _frame(lambda c: _carry(c, 13))
    if k == 2:      # lift: crate rising
        return _frame(lambda c: _carry(c, 9))
    return _frame(lambda c: _carry(c, 6))   # hold overhead


# 8-frame waddle cycle: every frame is distinct; contact poses at f=0 (left foot
# planted out) and f=4 (right foot planted out), both feet flat on those frames.
# (foot_l, foot_r, body_dx, body_dy, arm_l_dy, arm_r_dy, ant_dy, crate_bob)
WALK8 = [
    ((-2, 0), (1, 0), 1, 0, 1, -1, 0, 0),      # 0 contact: left foot out, planted
    ((-2, 1), (1, 0), 1, -1, 1, -1, 1, -1),     # 1 left foot lifting
    ((-2, 2), (1, 0), 1, -1, 0, 0, -1, -1),     # 2 left foot high (right planted)
    ((-1, 1), (2, 0), 0, 0, -1, 1, 0, 0),       # 3 left returning in air, right steps out planted
    ((-1, 0), (2, 0), -1, 0, -1, 1, 0, 0),      # 4 contact: right foot out, planted
    ((-1, 0), (2, 1), -1, -1, -1, 1, 1, -1),    # 5 right foot lifting
    ((-1, 0), (2, 2), -1, -1, 0, 0, -1, -1),    # 6 right foot high (left planted)
    ((-2, 0), (1, 1), 0, 0, 1, -1, 0, 0),       # 7 left steps out planted, right returning in air
]


def _walk_pose(f):
    fl, fr, bdx, bdy, ald, ard, ant, _bob = WALK8[f % 8]
    return dict(foot_l=fl, foot_r=fr, body_dx=bdx, body_dy=bdy,
                arm_l_dy=ald, arm_r_dy=ard, ant_dy=ant)


def _walk_frame(f):
    return _frame(lambda c: _robot(c, **_walk_pose(f)))


def _carry_walk_frame(f):
    fl, fr, bdx, _bdy, _ald, _ard, _ant, bob = WALK8[f % 8]
    # crate 16x14 at frame-local (8, 6) with +/-1 px bob (never moves sideways)
    crate_top = 6 + bob
    return _frame(lambda c: _carry(c, crate_top, foot_l=fl, foot_r=fr, body_dx=bdx))


def _place_frame(k):
    if k == 0:      # lower the crate
        return _frame(lambda c: _carry(c, 10))
    if k == 1:      # release: crate rests on the ground in front, robot peeks over it
        def d(c):
            _robot(c, ant_dy=-1)
            _crate(c, 8, 16)
        return _frame(d)
    if k == 2:      # stand (empty)
        return _frame(lambda c: _robot(c))
    # look toward where the crate went
    return _frame(lambda c: _robot(c, head_dx=1, eye_dx=1, arm_r_dy=-1, ant_dy=-1))


def _celebrate_frame(k):
    if k == 0:      # hop (whole robot 2px off the ground, arms up, happy eyes)
        return _frame(lambda c: _robot(c, all_dy=-2, arm_l_raise=True, arm_r_raise=True,
                                       eye='happy', ant_dy=-1, foot_l=(-1, 0), foot_r=(1, 0)))
    if k == 1:      # wave (right arm up)
        return _frame(lambda c: _robot(c, arm_r_raise=True, eye='happy', arm_l_dy=-1, ant_dy=0))
    if k == 2:      # antenna sparkle
        def d(c):
            _robot(c, ant_dy=0, eye='open')
            _star(c, 25, 5, 2)
            _star(c, 6, 7, 1)
            _star(c, 27, 11, 1)
        return _frame(d)
    # last frame == idle 0
    return _frame(lambda c: _robot(c))


def build_robot_sheet():
    sheet = Canvas(256, 128)
    for col in range(8):
        fx = col * F
        frames = [
            _idle_frame(col) if col < 4 else _pickup_frame(col - 4),
            _walk_frame(col),
            _carry_walk_frame(col),
            _place_frame(col) if col < 4 else _celebrate_frame(col - 4),
        ]
        for row, fr in enumerate(frames):
            sheet.blit(fr, fx, row * F, blend=False)
    return sheet
