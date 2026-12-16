#!/usr/bin/env python3
"""見本版（src/demo/）の投稿に使う風景の絵を、プログラムで描いて JPEG にする。

人の写真や、よそから持ってきた写真・素材・画像生成 AI は使わない。
グラデーション・ノイズ・ぼかし・図形の重なりだけで描く。乱数の種を決めているので、何度実行しても同じ絵になる。

使い方（Python 3 と numpy・Pillow が要る）:
    python scripts/demo/draw_photos.py            # すべて描く
    python scripts/demo/draw_photos.py sunset-sea # 名前を指定して描く

出力: src/demo/photos/{名前}.jpg（長い辺 1200px）と {名前}-thumb.jpg（長い辺 480px）
"""

import math
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

OUT = Path(__file__).resolve().parents[2] / 'src' / 'demo' / 'photos'
THUMB_SIDE = 480
QUALITY = 85
THUMB_QUALITY = 80

# ---- 部品 ----


def rgb(value):
    if isinstance(value, str):
        value = value.lstrip('#')
        return np.array([int(value[i:i + 2], 16) / 255 for i in (0, 2, 4)], np.float32)
    return np.asarray(value, np.float32)


def smoothstep(edge0, edge1, x):
    t = np.clip((x - edge0) / (edge1 - edge0), 0, 1)
    return t * t * (3 - 2 * t)


def mix(a, b, t):
    t = np.asarray(t, np.float32)
    if t.ndim == 2:
        t = t[..., None]
    return a + (b - a) * t


def over(base, color, alpha):
    """base の上に color を alpha の濃さで重ねる"""
    return mix(base, np.broadcast_to(rgb(color) if isinstance(color, str) else color, base.shape), alpha)


def screen(base, color, alpha):
    """光を足す重ね方（明るい部分が飽和しにくい）"""
    layer = np.broadcast_to(rgb(color) if isinstance(color, str) else color, base.shape) * np.asarray(alpha, np.float32)[..., None]
    return 1 - (1 - base) * (1 - layer)


def vgrad(h, w, stops):
    """縦のグラデーション。stops は (位置 0〜1, 色) の並び"""
    ys = np.linspace(0, 1, h, dtype=np.float32)
    pos = np.array([p for p, _ in stops], np.float32)
    cols = np.stack([rgb(c) for _, c in stops])
    column = np.stack([np.interp(ys, pos, cols[:, k]) for k in range(3)], axis=-1).astype(np.float32)
    return np.broadcast_to(column[:, None, :], (h, w, 3)).copy()


def coords(h, w):
    y, x = np.mgrid[0:h, 0:w].astype(np.float32)
    return y, x


def _box_axis(a, r, axis):
    pad = [(0, 0)] * a.ndim
    pad[axis] = (r + 1, r)
    c = np.cumsum(np.pad(a, pad, mode='edge'), axis=axis, dtype=np.float64)
    n = a.shape[axis]
    hi = np.take(c, np.arange(2 * r + 1, 2 * r + 1 + n), axis=axis)
    lo = np.take(c, np.arange(0, n), axis=axis)
    return ((hi - lo) / (2 * r + 1)).astype(np.float32)


def blur(a, sigma, sigma_y=None):
    """ガウスぼかし（箱ぼかしを 3 回かけて近づける）。sigma_y を渡すと縦と横で変える"""
    sigma_y = sigma if sigma_y is None else sigma_y
    out = a.astype(np.float32)
    for axis, s in ((1, sigma), (0, sigma_y)):
        if s < 0.5:
            continue
        r = max(1, int(round((math.sqrt(4 * s * s + 1) - 1) / 2)))
        for _ in range(3):
            out = _box_axis(out, r, axis)
    return out


def standardize(n):
    return np.clip((n - n.mean()) / (n.std() + 1e-6) * 0.18 + 0.5, 0, 1).astype(np.float32)


def fbm(h, w, rng, scale, octaves=6, gain=0.5, stretch=(1.0, 1.0)):
    """値のノイズを重ねた模様（0〜1）。scale は一番大きな模様の大きさ（px）。stretch=(横, 縦) で伸ばす"""
    total = np.zeros((h, w), np.float32)
    norm = 0.0
    amp = 1.0
    size = float(scale)
    for _ in range(octaves):
        gw = max(2, int(math.ceil(w / (size * stretch[0]))) + 2)
        gh = max(2, int(math.ceil(h / (size * stretch[1]))) + 2)
        grid = rng.random((gh, gw)).astype(np.float32)
        layer = np.asarray(Image.fromarray(grid).resize((w, h), Image.BICUBIC), np.float32)
        total += layer * amp
        norm += amp
        amp *= gain
        size /= 2
        if size < 1.5:
            break
    return standardize(total / norm)


def fbm1d(n, rng, scale, octaves=7, gain=0.5, ridged=False):
    """横に続く 1 本の線（山の稜線など）。0〜1"""
    x = np.arange(n, dtype=np.float32)
    total = np.zeros(n, np.float32)
    norm = 0.0
    amp = 1.0
    size = float(scale)
    for _ in range(octaves):
        points = rng.random(int(math.ceil(n / size)) + 3).astype(np.float32)
        t = x / size
        i = np.floor(t).astype(int)
        f = t - i
        f = f * f * (3 - 2 * f)
        value = points[i] * (1 - f) + points[i + 1] * f
        if ridged:
            value = 1 - np.abs(value * 2 - 1)
        total += value * amp
        norm += amp
        amp *= gain
        size /= 2
        if size < 1:
            break
    return total / norm


def glow(h, w, cx, cy, sigma):
    y, x = coords(h, w)
    return np.exp(-((x - cx) ** 2 + (y - cy) ** 2) / (2 * sigma * sigma)).astype(np.float32)


def disc(h, w, cx, cy, r, soft=1.2):
    y, x = coords(h, w)
    d = np.sqrt((x - cx) ** 2 + (y - cy) ** 2)
    return smoothstep(r + soft, r - soft, d)


def below(h, w, line, soft=1.0):
    """各列の line[x] より下（画面の下側）を 1 にする。境目は soft px でなめらかに"""
    y, _ = coords(h, w)
    return smoothstep(-soft, soft, y - line[None, :])


def vignette(img, strength=0.28):
    h, w, _ = img.shape
    y, x = coords(h, w)
    r2 = ((x / w - 0.5) ** 2 + (y / h - 0.5) ** 2) / 0.5
    return img * (1 - strength * r2)[..., None]


def shapes(h, w, draw, ss=2):
    """PIL で図形を描いた層（色, 濃さ）。ss 倍で描いてから縮め、縁をなめらかにする"""
    layer = Image.new('RGBA', (w * ss, h * ss), (0, 0, 0, 0))
    draw(ImageDraw.Draw(layer, 'RGBA'), ss)
    layer = layer.resize((w, h), Image.LANCZOS)
    data = np.asarray(layer, np.float32) / 255
    return data[..., :3], data[..., 3]


def col255(color, alpha=1.0):
    c = rgb(color)
    return (int(c[0] * 255), int(c[1] * 255), int(c[2] * 255), int(alpha * 255))


def reflect(img, horizon, rng, ripple=1.0, darken=0.78, tint='#1d2a40', tint_amount=0.35, squash=1.0):
    """horizon より下を、上の景色を映した水面にする"""
    h, w, _ = img.shape
    y0 = int(horizon)
    rows = np.arange(h)
    depth = np.clip((rows - y0) / max(1, h - y0), 0, 1).astype(np.float32)
    waves = fbm(h, w, rng, 40, octaves=5, stretch=(7, 1))
    dx = (waves - 0.5) * (4 + 46 * depth[:, None]) * ripple
    dy = (fbm(h, w, rng, 20, octaves=4, stretch=(6, 1)) - 0.5) * (2 + 10 * depth[:, None]) * ripple
    src_y = np.clip(y0 - (rows[:, None] - y0) * squash + dy, 0, y0 - 1).astype(int)
    src_x = np.clip(np.arange(w)[None, :] + dx, 0, w - 1).astype(int)
    mirrored = img[src_y, src_x] * darken
    mirrored = mix(mirrored, np.broadcast_to(rgb(tint), mirrored.shape), tint_amount * depth[:, None] ** 0.8)
    out = img.copy()
    out[y0:] = mirrored[y0:]
    return out


def stars(h, w, rng, count, limit_y=None, weight=None, color='#ffffff'):
    """星。明るさはまばらに（暗い星が多く、明るい星は少ない）"""
    layer = np.zeros((h, w), np.float32)
    ys = rng.random(count) * (limit_y if limit_y else h)
    xs = rng.random(count) * w
    if weight is not None:
        keep = rng.random(count) < weight[ys.astype(int).clip(0, h - 1), xs.astype(int).clip(0, w - 1)]
        ys, xs = ys[keep], xs[keep]
    brightness = rng.random(len(xs)) ** 3.5
    layer[ys.astype(int).clip(0, h - 1), xs.astype(int).clip(0, w - 1)] = 0.35 + brightness * 0.9
    soft = blur(layer, 0.6) * 3.2
    big = np.zeros_like(layer)
    for i in np.argsort(brightness)[-max(1, len(xs) // 60):]:
        big += glow(h, w, xs[i], ys[i], 2.2) * brightness[i]
    return np.clip(soft + big * 0.9, 0, 1), rgb(color)


def conifers(draw, ss, rng, base_line, count, height, color, x_range=None, jitter=0.25):
    """針葉樹の影を並べる（PIL に描く）"""
    w = len(base_line)
    lo, hi = x_range or (0, w)
    for _ in range(count):
        x = rng.uniform(lo, hi)
        base = base_line[int(np.clip(x, 0, w - 1))] + rng.uniform(0, height * 0.35)
        tree_h = height * rng.uniform(1 - jitter, 1 + jitter)
        half = tree_h * rng.uniform(0.18, 0.26)
        tiers = 4
        points = [(x * ss, (base - tree_h) * ss)]
        for k in range(1, tiers + 1):
            ty = base - tree_h + tree_h * k / tiers
            tw = half * (k / tiers) ** 0.9
            points.append(((x + tw) * ss, ty * ss))
            points.append(((x + tw * 0.55) * ss, (ty - tree_h * 0.06) * ss))
        right = points[1:]
        left = [((2 * x * ss - px), py) for px, py in reversed(right)]
        draw.polygon([points[0], *right, (x * ss, (base + 2) * ss), *left], fill=color)


# ---- 風景 ----


def sunset_sea(rng):
    w, h = 1200, 900
    y0 = h * 0.57
    img = vgrad(h, w, [(0, '#28305f'), (0.22, '#5a4a7d'), (0.42, '#b0667a'), (0.52, '#ec8d5c'), (0.57, '#f8be78'), (1, '#f8be78')])
    sx, sy = w * 0.62, y0 - h * 0.045
    img = screen(img, '#ffcf8a', glow(h, w, sx, sy, h * 0.09) * 0.75)
    img = screen(img, '#ff9a5c', glow(h, w, sx, sy, h * 0.3) * 0.35)
    y, x = coords(h, w)
    clouds = fbm(h, w, rng, 220, stretch=(5, 1))
    band = smoothstep(h * 0.12, h * 0.26, y) * smoothstep(h * 0.52, h * 0.4, y)
    density = smoothstep(0.5, 0.72, clouds) * band
    lit = mix(rgb('#5e3f6e'), rgb('#ffb07a'), smoothstep(h * 0.15, h * 0.5, y) * (0.4 + 0.6 * glow(h, w, sx, sy, w * 0.35)))
    img = mix(img, lit, density * 0.85)
    img = over(img, '#fff3d6', disc(h, w, sx, sy, h * 0.034, 1.5))
    # 遠くの岬
    ridge = y0 - 4 - fbm1d(w, rng, 260) * h * 0.05 * smoothstep(w * 0.34, w * 0.05, np.arange(w, dtype=np.float32))
    img = over(img, '#3a2b49', below(h, w, ridge) * (y < y0 + 1))
    img = reflect(img, y0, rng, ripple=0.9, darken=0.8, tint='#1b2140', tint_amount=0.55)
    # 光の道
    depth = np.clip((y - y0) / (h - y0), 0, 1)
    path = np.exp(-((x - sx) / (w * 0.012 + w * 0.13 * depth)) ** 2) * (y > y0)
    sparkle = fbm(h, w, rng, 6, octaves=3, stretch=(5, 1))
    img = screen(img, '#ffd99b', path * smoothstep(0.56, 0.7, sparkle) * 0.95)
    img = screen(img, '#ffc47a', blur(np.exp(-((y - y0) / 2.0) ** 2) * glow(h, w, sx, y0, w * 0.25), 1) * 0.6)
    return vignette(img, 0.3)


def beach_morning(rng):
    w, h = 1200, 900
    y0 = h * 0.4
    img = vgrad(h, w, [(0, '#5d9fd6'), (0.3, '#a7cfec'), (0.4, '#e3f0f4'), (1, '#e3f0f4')])
    y, x = coords(h, w)
    img = screen(img, '#fff2d8', glow(h, w, w * 0.82, h * 0.05, h * 0.3) * 0.55)
    clouds = fbm(h, w, rng, 120, stretch=(3, 1))
    low = smoothstep(y0 - h * 0.14, y0 - h * 0.03, y) * (y < y0)
    img = mix(img, mix(rgb('#ffffff'), rgb('#c9d6e2'), smoothstep(0.6, 0.8, clouds)), smoothstep(0.5, 0.66, clouds) * low * 0.9)
    shore = h * 0.68 + fbm1d(w, rng, 500) * h * 0.08 - np.linspace(0, h * 0.05, w)
    depth = np.clip((y - y0) / (shore[None, :] - y0), 0, 1)
    sea = mix(mix(rgb('#2f7fa6'), rgb('#3fb2bd'), smoothstep(0.1, 0.65, depth)), rgb('#9bded3'), smoothstep(0.65, 1.0, depth))
    img = np.where((y >= y0)[..., None], sea, img)
    # 波の筋（遠いほど細かい）
    phase = np.log1p(depth * 40) * 9 + fbm(h, w, rng, 60, octaves=4, stretch=(6, 1)) * 4
    crest = smoothstep(0.82, 0.98, np.sin(phase) * 0.5 + 0.5) * (y > y0) * (0.15 + 0.35 * depth)
    img = screen(img, '#ffffff', crest)
    sand = vgrad(h, w, [(0, '#efdcb6'), (0.75, '#e6cfa3'), (1, '#d4b688')])
    grain = fbm(h, w, rng, 4, octaves=2)
    sand = sand * (0.96 + 0.08 * grain)[..., None]
    wet = smoothstep(shore + 6, shore + 26, y) * smoothstep(shore + 70, shore + 26, y)
    sand = mix(sand, sand * 0.82, wet * 0.6)
    land = below(h, w, shore, 2.5)
    img = mix(img, sand, land)
    foam_noise = fbm(h, w, rng, 18, octaves=4, stretch=(4, 1))
    foam = smoothstep(shore - 18, shore - 2, y) * smoothstep(shore + 16, shore + 2, y) * smoothstep(0.35, 0.6, foam_noise)
    img = over(img, '#ffffff', foam * 0.92)
    img = screen(img, '#ffffff', np.exp(-((y - y0) / 1.5) ** 2) * 0.4)
    return vignette(img, 0.22)


def summer_clouds(rng):
    w, h = 1200, 900
    img = vgrad(h, w, [(0, '#1f63b5'), (0.5, '#4f93d6'), (0.78, '#a9d1f0'), (1, '#a9d1f0')])
    y, x = coords(h, w)
    base_y = h * 0.64
    shape = (glow(h, w, w * 0.45, h * 0.34, h * 0.2) * 1.15 + glow(h, w, w * 0.36, h * 0.5, h * 0.14)
             + glow(h, w, w * 0.6, h * 0.5, h * 0.15) + glow(h, w, w * 0.84, h * 0.55, h * 0.08) * 0.85
             + glow(h, w, w * 0.12, h * 0.58, h * 0.07) * 0.8)
    detail = fbm(h, w, rng, 120, octaves=7, gain=0.55)
    density = shape + (detail - 0.5) * 0.95
    density *= smoothstep(base_y + 8, base_y - 30, y)
    soft = blur(density, 5)
    gy, gx = np.gradient(soft)
    # 左上からの光。光の方へ向かって薄くなる縁（雲の上の面）を明るくする
    lit = np.clip(-(gx * -0.55 + gy * -0.83) * 45, 0, 1)
    texture = fbm(h, w, rng, 40, octaves=4)
    bright = np.clip(0.62 + 0.42 * lit - 0.42 * smoothstep(h * 0.32, base_y, y) + (texture - 0.5) * 0.18, 0, 1)
    cloud = mix(rgb('#7f8ea8'), rgb('#ffffff'), bright)
    alpha = smoothstep(0.36, 0.6, density)
    img = mix(img, cloud, alpha)
    wisps = smoothstep(0.6, 0.8, fbm(h, w, rng, 200, stretch=(5, 1))) * smoothstep(h * 0.3, h * 0.05, y)
    img = mix(img, rgb('#f4f8fd'), wisps * 0.55)
    far = h * 0.7 + fbm1d(w, rng, 400) * h * 0.06
    near = h * 0.8 + fbm1d(w, rng, 600) * h * 0.1
    img = mix(img, mix(rgb('#6f9e8a'), rgb('#5a8a64'), smoothstep(far[None, :], far[None, :] + 80, y)), below(h, w, far, 1.5))

    def trees(draw, ss):
        for _ in range(170):
            tx = rng.uniform(0, w)
            ty = far[int(tx)] + rng.uniform(-2, 10)
            r = rng.uniform(4, 9)
            draw.ellipse([(tx - r) * ss, (ty - r * 1.4) * ss, (tx + r) * ss, (ty + r * 0.3) * ss], fill=col255('#3f6b47', 0.9))

    t_rgb, t_a = shapes(h, w, trees)
    img = mix(img, t_rgb, t_a)
    grass = mix(rgb('#5a9a3c'), rgb('#2f6a27'), smoothstep(near[None, :], h, y))
    grass = grass * (0.9 + 0.2 * fbm(h, w, rng, 30, octaves=4, stretch=(3, 1)))[..., None]
    img = mix(img, grass, below(h, w, near, 1.5))
    return vignette(img, 0.2)


def mountain_ridge(rng):
    w, h = 1200, 800
    img = vgrad(h, w, [(0, '#9fb9d6'), (0.35, '#d9dbe0'), (0.5, '#f3d9bb'), (1, '#f3d9bb')])
    y, x = coords(h, w)
    img = screen(img, '#fff0cf', glow(h, w, w * 0.78, h * 0.36, h * 0.18) * 0.8)
    layers = [('#b3bfd1', 0.40, 0.10), ('#8d9fbb', 0.5, 0.12), ('#687e9e', 0.6, 0.14), ('#465d7d', 0.72, 0.15), ('#2a3d58', 0.84, 0.16)]
    for index, (color, base, amp) in enumerate(layers):
        line = h * base - fbm1d(w, rng, 380 - index * 30, ridged=True) * h * amp - fbm1d(w, rng, 900) * h * 0.06
        mask = below(h, w, line, 1.2)
        body = mix(rgb(color), rgb(color) * 0.86, smoothstep(line[None, :], line[None, :] + 200, y))
        img = mix(img, body, mask)
        # 谷にたまる霧
        mist = smoothstep(line[None, :] + 30, line[None, :] + 160, y)
        img = mix(img, rgb('#e8dccd'), mist * mask * (0.35 - index * 0.04))
    return vignette(img, 0.22)


def snow_mountain(rng):
    w, h = 1200, 900
    img = vgrad(h, w, [(0, '#1b56a3'), (0.45, '#4f8fd0'), (0.8, '#a6cdee'), (1, '#a6cdee')])
    y, x = coords(h, w)
    px, peak = w * 0.5, h * 0.16
    xs = np.arange(w, dtype=np.float32)
    dx = (xs - px) / w
    shoulders = fbm1d(w, rng, 220, ridged=True) * h * 0.09 * smoothstep(0.02, 0.2, np.abs(dx))
    # 頂上は少し丸める
    ridge = peak + np.sqrt(dx * dx + 0.0004) ** 0.8 * h * 0.9 - 0.0004 ** 0.4 * h * 0.9 - shoulders + (fbm1d(w, rng, 24) - 0.5) * h * 0.012
    ridge = np.clip(ridge, peak, h * 0.7)
    # 頂上から放射状に伸びる尾根と谷
    theta = np.arctan2(x - px, y - peak + 2)
    rays = fbm1d(2048, rng, 46, octaves=5, ridged=True)
    facet = rays[((theta + math.pi) / (2 * math.pi) * 2047).astype(int)]
    facet = facet + (fbm(h, w, rng, 30, octaves=4, stretch=(0.7, 1.5)) - 0.5) * 0.35
    wobble = (fbm(h, w, rng, 90, octaves=4) - 0.5) * 90
    side = np.tanh((px - x + wobble) / (w * 0.07))
    light = np.clip(0.55 + 0.33 * side + (facet - 0.55) * 0.9, 0, 1)
    altitude = (y - ridge[None, :]) / (h * 0.55)
    snowness = 1.15 - altitude * 1.35 - (1 - facet) * 0.75 * smoothstep(0.05, 0.45, altitude) + (fbm(h, w, rng, 18, octaves=3) - 0.5) * 0.25
    snow_cover = smoothstep(0.28, 0.42, snowness)
    snow_col = mix(rgb('#7c94c0'), rgb('#f7fafe'), light)
    rock_col = mix(rgb('#2c3343'), rgb('#7d8696'), light)
    body = mix(rock_col, snow_col, snow_cover)
    body = mix(body, rgb('#a9c2e2'), smoothstep(h * 0.42, h * 0.72, y) * 0.5)
    img = mix(img, body, below(h, w, ridge, 1.0))
    img = mix(img, rgb('#cfe0f1'), smoothstep(h * 0.58, h * 0.75, y) * 0.4)
    forest_line = h * 0.74 + fbm1d(w, rng, 200) * h * 0.04

    def forest(draw, ss):
        conifers(draw, ss, rng, forest_line, 420, h * 0.07, col255('#2c4a44'))
        conifers(draw, ss, rng, forest_line + h * 0.06, 260, h * 0.12, col255('#1b3229'))

    f_rgb, f_a = shapes(h, w, forest)
    img = mix(img, f_rgb, f_a)
    img = mix(img, rgb('#1b3229'), below(h, w, forest_line + h * 0.09, 2))
    snowfield = h * 0.88 + fbm1d(w, rng, 500) * h * 0.04
    field = mix(rgb('#eef3fa'), rgb('#b8c9e2'), smoothstep(snowfield[None, :], h, y) * 0.8)
    field = field * (0.97 + 0.06 * fbm(h, w, rng, 60, octaves=4, stretch=(4, 1)))[..., None]
    img = mix(img, field, below(h, w, snowfield, 1.5))
    return vignette(img, 0.2)


def mountain_lake(rng):
    w, h = 1200, 900
    y0 = h * 0.55
    img = vgrad(h, w, [(0, '#5f7fb8'), (0.3, '#a5a8cc'), (0.48, '#eab9a4'), (0.55, '#f6d3b0'), (1, '#f6d3b0')])
    y, x = coords(h, w)
    img = screen(img, '#ffe4c2', glow(h, w, w * 0.3, y0 - h * 0.08, h * 0.2) * 0.6)
    far = y0 - h * 0.1 - fbm1d(w, rng, 300, ridged=True) * h * 0.22
    snow = smoothstep(far[None, :] + h * 0.07, far[None, :] + h * 0.01, y) * smoothstep(0.35, 0.55, fbm(h, w, rng, 30, octaves=4, stretch=(0.5, 2)))
    body = mix(rgb('#7d84a8'), rgb('#f6e9ea'), snow * 0.9)
    img = mix(img, body, below(h, w, far, 1.0))
    img = mix(img, rgb('#e2c3bd'), smoothstep(far[None, :] + 20, y0, y) * below(h, w, far) * 0.45)
    near = y0 - h * 0.04 - fbm1d(w, rng, 220) * h * 0.06
    shore = np.full(w, y0, np.float32)

    def forest(draw, ss):
        conifers(draw, ss, rng, near + h * 0.04, 300, h * 0.06, col255('#2f4a4a'))
        conifers(draw, ss, rng, shore, 260, h * 0.08, col255('#1f3535'))

    f_rgb, f_a = shapes(h, w, forest)
    f_a = f_a * (y < y0 + 1)
    img = mix(img, f_rgb, f_a)
    img = mix(img, rgb('#24393a'), below(h, w, near + h * 0.045, 1.0) * (y < y0))
    img = reflect(img, y0, rng, ripple=0.35, darken=0.85, tint='#2a4058', tint_amount=0.4)
    streak = smoothstep(0.62, 0.8, fbm(h, w, rng, 12, octaves=3, stretch=(12, 1))) * (y > y0)
    img = screen(img, '#f3dcc8', streak * 0.25)
    return vignette(img, 0.25)


def misty_hills(rng):
    w, h = 1200, 800
    img = vgrad(h, w, [(0, '#c7d3cf'), (0.45, '#eef0e4'), (1, '#eef0e4')])
    y, x = coords(h, w)
    sx, sy = w * 0.27, h * 0.2
    img = screen(img, '#fff4d4', glow(h, w, sx, sy, h * 0.16) * 0.9)
    img = over(img, '#fffaf0', disc(h, w, sx, sy, h * 0.035, 3))
    angle = np.arctan2(y - sy, x - sx)
    rays = smoothstep(0.55, 0.8, fbm1d(4096, rng, 40)[((angle + math.pi) / (2 * math.pi) * 4095).astype(int)])
    img = screen(img, '#fff5dc', rays * glow(h, w, sx, sy, h * 0.6) * 0.18)
    colors = ['#a9bdb3', '#8aa699', '#6b8f7d', '#4b7360', '#2f5443']
    for index, color in enumerate(colors):
        base = h * (0.42 + index * 0.11)
        line = base - fbm1d(w, rng, 520 - index * 40) * h * 0.12

        def trees(draw, ss, line=line, index=index):
            conifers(draw, ss, rng, line + 3, 160 + index * 40, h * (0.025 + index * 0.012), col255(colors[index]), jitter=0.35)

        t_rgb, t_a = shapes(h, w, trees)
        img = mix(img, t_rgb, t_a)
        img = mix(img, rgb(color), below(h, w, line + 2, 1.2))
        fog = smoothstep(line[None, :] + 20, line[None, :] + 140, y) * below(h, w, line)
        img = mix(img, rgb('#eef0e4'), fog * 0.55)
    return vignette(img, 0.18)


def flower_field(rng):
    w, h = 1200, 900
    y0 = h * 0.44
    img = vgrad(h, w, [(0, '#7fb6e6'), (0.35, '#c4e0f2'), (0.44, '#eef5f2'), (1, '#eef5f2')])
    y, x = coords(h, w)
    img = screen(img, '#fff3d0', glow(h, w, w * 0.2, h * 0.08, h * 0.3) * 0.5)
    hill = y0 - fbm1d(w, rng, 500) * h * 0.06
    img = mix(img, rgb('#8fb3a6'), below(h, w, hill - h * 0.03, 1.2) * (y < y0 + 5))
    treeline = hill + 2

    def trees(draw, ss):
        for _ in range(260):
            tx = rng.uniform(0, w)
            ty = treeline[int(tx)]
            r = rng.uniform(6, 16)
            draw.ellipse([(tx - r) * ss, (ty - r * 1.5) * ss, (tx + r) * ss, (ty + r * 0.2) * ss], fill=col255('#4c7a5a', 0.95))

    t_rgb, t_a = shapes(h, w, trees)
    img = mix(img, blur(t_rgb, 0.8), blur(t_a, 0.8))
    field = mix(rgb('#9cbf63'), rgb('#3f7030'), smoothstep(y0, h, y) ** 0.8)
    field = field * (0.9 + 0.2 * fbm(h, w, rng, 40, octaves=4, stretch=(4, 1)))[..., None]
    img = mix(img, field, below(h, w, treeline + 4, 1.0))
    palette = ['#f6d23c', '#ffffff', '#f49ac1', '#b48ae0', '#ef5a4f', '#f7a43a']
    weights = np.array([0.28, 0.16, 0.2, 0.14, 0.12, 0.1])

    def flowers(depth_lo, depth_hi, count):
        def draw_layer(draw, ss):
            for _ in range(count):
                u = rng.uniform(depth_lo, depth_hi)
                fy = treeline.mean() + 8 + (h - treeline.mean()) * u ** 1.6
                fx = rng.uniform(-20, w + 20)
                size = 1.2 + u ** 1.6 * 26
                color = palette[rng.choice(len(palette), p=weights)]
                if size < 5:
                    draw.ellipse([(fx - size) * ss, (fy - size * 0.6) * ss, (fx + size) * ss, (fy + size * 0.6) * ss], fill=col255(color, 0.95))
                    continue
                stem = col255('#3c6b2f', 0.9)
                draw.line([(fx * ss, fy * ss), ((fx + rng.uniform(-3, 3)) * ss, (fy + size * 2.2) * ss)], fill=stem, width=max(1, int(size * 0.12 * ss)))
                petals = 5 + int(rng.integers(0, 4))
                turn = rng.uniform(0, math.pi)
                for k in range(petals):
                    a = turn + k * 2 * math.pi / petals
                    cx, cy = fx + math.cos(a) * size * 0.55, fy + math.sin(a) * size * 0.32
                    draw.ellipse([(cx - size * 0.45) * ss, (cy - size * 0.28) * ss, (cx + size * 0.45) * ss, (cy + size * 0.28) * ss], fill=col255(color, 0.95))
                draw.ellipse([(fx - size * 0.2) * ss, (fy - size * 0.14) * ss, (fx + size * 0.2) * ss, (fy + size * 0.14) * ss], fill=col255('#c98a1c'))
        return draw_layer

    for lo, hi, count, sigma in ((0.0, 0.35, 5200, 0.4), (0.3, 0.7, 1500, 0.7), (0.65, 0.92, 260, 1.4), (0.9, 1.15, 45, 5.0)):
        f_rgb, f_a = shapes(h, w, flowers(lo, hi, count))
        img = mix(img, blur(f_rgb, sigma), blur(f_a, sigma))
    return vignette(img, 0.24)


def maple_leaf(cx, cy, r, turn):
    points = []
    for k in range(120):
        t = k / 120 * 2 * math.pi
        lobe = 0.0
        for center, length in ((-math.pi / 2, 1.0), (-math.pi / 2 + 1.2, 0.92), (-math.pi / 2 - 1.2, 0.92), (-math.pi / 2 + 2.3, 0.6), (-math.pi / 2 - 2.3, 0.6)):
            d = math.atan2(math.sin(t - center), math.cos(t - center))
            lobe = max(lobe, length * math.exp(-(d / 0.33) ** 2))
        rr = r * (0.32 + 0.68 * lobe + 0.05 * math.sin(t * 22))
        a = t + turn
        points.append((cx + math.cos(a) * rr, cy + math.sin(a) * rr))
    return points


def autumn_leaves(rng):
    w, h = 1200, 900
    img = vgrad(h, w, [(0, '#8fbde6'), (0.5, '#d4e4ee'), (1, '#f4e3c4')])
    y, x = coords(h, w)
    sx, sy = w * 0.6, h * 0.38
    img = screen(img, '#fff1cc', glow(h, w, sx, sy, h * 0.22) * 0.9)
    palette = ['#d8341c', '#ee6a1b', '#f4a52c', '#f7c548', '#b51f2a', '#e2502a']

    def far(draw, ss):
        for _ in range(900):
            cx, cy = rng.uniform(-60, w + 60), rng.uniform(-60, h + 60)
            if math.hypot(cx - sx, cy - sy) < rng.uniform(90, 200):
                continue
            r = rng.uniform(30, 80)
            draw.ellipse([(cx - r) * ss, (cy - r * 0.8) * ss, (cx + r) * ss, (cy + r * 0.8) * ss], fill=col255(palette[rng.integers(0, len(palette))], 0.55))

    f_rgb, f_a = shapes(h, w, far, ss=1)
    img = mix(img, blur(f_rgb, 9), blur(f_a, 9))

    def branches(draw, ss):
        def grow(x0, y0, angle, length, width, depth):
            x1 = x0 + math.cos(angle) * length
            y1 = y0 + math.sin(angle) * length
            draw.line([(x0 * ss, y0 * ss), (x1 * ss, y1 * ss)], fill=col255('#3b2418'), width=max(1, int(width * ss)))
            if depth == 0:
                return
            for turn in (-0.45, 0.4):
                grow(x1, y1, angle + turn + rng.uniform(-0.25, 0.25), length * rng.uniform(0.62, 0.78), width * 0.68, depth - 1)

        grow(-20, h * 0.15, 0.25, 260, 26, 6)
        grow(w + 20, h * 0.02, math.pi - 0.45, 240, 22, 6)
        grow(w * 0.15, h + 20, -1.25, 230, 24, 5)

    b_rgb, b_a = shapes(h, w, branches)
    img = mix(img, blur(b_rgb, 1.2), blur(b_a, 1.2))

    def leaves(count, r_lo, r_hi, alpha):
        def draw_layer(draw, ss):
            for _ in range(count):
                cx, cy = rng.uniform(-30, w + 30), rng.uniform(-30, h + 30)
                if math.hypot(cx - sx, cy - sy) < rng.uniform(60, 170):
                    continue
                r = rng.uniform(r_lo, r_hi)
                color = rgb(palette[rng.integers(0, len(palette))]) * rng.uniform(0.75, 1.05)
                draw.polygon([(px * ss, py * ss) for px, py in maple_leaf(cx, cy, r, rng.uniform(-0.6, 0.6))], fill=col255(np.clip(color, 0, 1), alpha))
        return draw_layer

    l_rgb, l_a = shapes(h, w, leaves(900, 12, 22, 0.92))
    img = mix(img, blur(l_rgb, 0.6), blur(l_a, 0.6))
    l_rgb, l_a = shapes(h, w, leaves(160, 24, 40, 0.95))
    img = mix(img, l_rgb, l_a)
    # 光に透けた葉
    img = screen(img, '#ffcf6a', glow(h, w, sx, sy, h * 0.35) * 0.35)
    l_rgb, l_a = shapes(h, w, leaves(14, 70, 120, 0.9), ss=1)
    img = mix(img, blur(l_rgb, 7), blur(l_a, 7) * 0.9)
    return vignette(img, 0.3)


def autumn_hill(rng):
    w, h = 1200, 800
    img = vgrad(h, w, [(0, '#6aa3db'), (0.45, '#bcd8ee'), (1, '#bcd8ee')])
    y, x = coords(h, w)
    clouds = fbm(h, w, rng, 200, stretch=(4, 1))
    img = mix(img, rgb('#ffffff'), smoothstep(0.55, 0.75, clouds) * smoothstep(h * 0.4, h * 0.1, y) * 0.8)
    far = h * 0.4 - fbm1d(w, rng, 420, ridged=True) * h * 0.13
    img = mix(img, mix(rgb('#8f97b8'), rgb('#aaa6ba'), smoothstep(far[None, :], far[None, :] + 150, y)), below(h, w, far, 1.0))
    palette = ['#c9361f', '#e2571f', '#ef7f22', '#f2a531', '#f6c94a', '#a72a22', '#7f8f3a', '#d5482a']
    region = fbm(h, w, rng, 130, octaves=4)
    layers = ((0.55, 0.12, 3.0, 5.5, 0.45, 5200), (0.72, 0.14, 5.5, 9.5, 0.18, 3000), (0.93, 0.18, 10.0, 17.0, 0.0, 1100))
    for base, amp, r_lo, r_hi, haze, count in layers:
        line = h * base - fbm1d(w, rng, 520, octaves=6) * h * amp
        img = mix(img, mix(rgb('#5b2c25'), rgb('#b9b3c4'), haze), below(h, w, line + r_hi * 0.6, 1.0))

        def crowns(draw, ss, line=line, r_lo=r_lo, r_hi=r_hi, haze=haze, count=count):
            spots = []
            for _ in range(count):
                cx = rng.uniform(-10, w + 10)
                top = line[int(np.clip(cx, 0, w - 1))]
                cy = rng.uniform(top + r_lo * 0.3, h + r_hi)
                spots.append((cy, cx))
            for cy, cx in sorted(spots):
                r = rng.uniform(r_lo, r_hi)
                pick = int(region[int(np.clip(cy, 0, h - 1)), int(np.clip(cx, 0, w - 1))] * len(palette)) + int(rng.integers(-1, 2))
                color = rgb(palette[int(np.clip(pick, 0, len(palette) - 1))]) * rng.uniform(0.85, 1.06)
                color = np.clip(color + (rgb('#b9b3c4') - color) * haze, 0, 1)
                draw.ellipse([(cx - r) * ss, (cy - r * 0.85) * ss, (cx + r) * ss, (cy + r * 0.95) * ss], fill=col255(color * 0.6))
                draw.ellipse([(cx - r * 0.95) * ss, (cy - r * 0.95) * ss, (cx + r * 0.7) * ss, (cy + r * 0.45) * ss], fill=col255(color))
                draw.ellipse([(cx - r * 0.6) * ss, (cy - r * 0.8) * ss, (cx + r * 0.1) * ss, (cy - r * 0.15) * ss], fill=col255(np.clip(color * 1.15, 0, 1), 0.8))

        c_rgb, c_a = shapes(h, w, crowns)
        img = mix(img, c_rgb, c_a)
    return vignette(img, 0.25)


def night_sea(rng):
    w, h = 1200, 900
    y0 = h * 0.62
    img = vgrad(h, w, [(0, '#04060e'), (0.4, '#0c1630'), (0.6, '#1f2f55'), (0.62, '#2c3d66'), (1, '#2c3d66')])
    y, x = coords(h, w)
    s, color = stars(h, w, rng, 1400, limit_y=y0)
    img = screen(img, color, s * smoothstep(y0, y0 - h * 0.15, y))
    mx, my = w * 0.34, h * 0.2
    img = screen(img, '#b9c6ef', glow(h, w, mx, my, h * 0.07) * 0.5)
    img = screen(img, '#7d8fc7', glow(h, w, mx, my, h * 0.25) * 0.25)
    moon = disc(h, w, mx, my, h * 0.038, 1.2)
    craters = fbm(h, w, rng, 14, octaves=3)
    img = over(img, mix(rgb('#f7f2de'), rgb('#cfc8b0'), smoothstep(0.55, 0.75, craters)), moon)
    clouds = fbm(h, w, rng, 160, stretch=(5, 1))
    band = smoothstep(h * 0.25, h * 0.35, y) * smoothstep(h * 0.55, h * 0.42, y)
    lit = mix(rgb('#1c2645'), rgb('#9aa7cf'), glow(h, w, mx, my, w * 0.3))
    img = mix(img, lit, smoothstep(0.55, 0.75, clouds) * band * 0.7)
    img = reflect(img, y0, rng, ripple=1.0, darken=0.6, tint='#060b18', tint_amount=0.6)
    depth = np.clip((y - y0) / (h - y0), 0, 1)
    path = np.exp(-((x - mx) / (w * 0.01 + w * 0.12 * depth)) ** 2) * (y > y0)
    sparkle = fbm(h, w, rng, 5, octaves=3, stretch=(6, 1))
    img = screen(img, '#dfe6ff', path * smoothstep(0.58, 0.72, sparkle) * 0.85)
    for lx in rng.uniform(w * 0.55, w * 0.95, 3):
        img = screen(img, '#ffcf8a', glow(h, w, lx, y0 - 1.5, 1.6) * 0.9)
    return vignette(img, 0.32)


def city_lights(rng):
    w, h = 1200, 900
    y0 = h * 0.7
    img = vgrad(h, w, [(0, '#16204a'), (0.35, '#3a3e78'), (0.55, '#8a5f8e'), (0.68, '#ee9c6e'), (1, '#ee9c6e')])
    y, x = coords(h, w)

    def skyline(draw, ss, base, h_lo, h_hi, body, lit_alpha, density):
        cursor = -10
        while cursor < w + 10:
            bw = rng.uniform(26, 80)
            bh = rng.uniform(h_lo, h_hi) * (1.6 if rng.random() < 0.1 else 1)
            top = base - bh
            draw.rectangle([cursor * ss, top * ss, (cursor + bw) * ss, (base + 2) * ss], fill=body)
            if rng.random() < 0.15:
                ax = cursor + bw * 0.5
                draw.line([(ax * ss, top * ss), (ax * ss, (top - bh * 0.15) * ss)], fill=body, width=2 * ss)
                draw.ellipse([(ax - 2.5) * ss, (top - bh * 0.15 - 2.5) * ss, (ax + 2.5) * ss, (top - bh * 0.15 + 2.5) * ss], fill=col255('#ff4a3a'))
            gx, gy = rng.uniform(6, 9), rng.uniform(8, 11)
            for wy in np.arange(top + 6, base - 4, gy):
                for wx in np.arange(cursor + 4, cursor + bw - 4, gx):
                    if rng.random() < density:
                        tone = '#ffd58a' if rng.random() < 0.7 else '#e8f0ff'
                        draw.rectangle([wx * ss, wy * ss, (wx + gx * 0.5) * ss, (wy + gy * 0.45) * ss], fill=col255(tone, lit_alpha * rng.uniform(0.5, 1)))
            cursor += bw + rng.uniform(-6, 4)

    far_rgb, far_a = shapes(h, w, lambda d, ss: skyline(d, ss, y0, 60, 170, col255('#3a3557'), 0.6, 0.28))
    img = mix(img, far_rgb, far_a)
    near_rgb, near_a = shapes(h, w, lambda d, ss: skyline(d, ss, y0, 120, 330, col255('#1a1a2c'), 0.95, 0.36))
    img = mix(img, near_rgb, near_a)
    img = screen(img, '#ffb36b', smoothstep(y0 - 120, y0, y) * (y < y0) * 0.12)
    img = screen(img, '#ff9f6b', smoothstep(y0 - 260, y0, y) * (y < y0) * 0.1)
    reflection = reflect(img, y0, rng, ripple=0.35, darken=0.55, tint='#0b0f22', tint_amount=0.5, squash=1.0)
    streaks = blur(reflection, 1.2, 16)
    img = np.where((y >= y0)[..., None], streaks, img)

    def bokeh(draw, ss):
        for _ in range(16):
            bx, by = rng.uniform(w * 0.45, w * 1.05), rng.uniform(h * 0.86, h * 1.04)
            r = rng.uniform(14, 30)
            tone = ['#ffcf7a', '#ff9e6a', '#9fc3ff', '#ffe7b0'][rng.integers(0, 4)]
            draw.ellipse([(bx - r) * ss, (by - r) * ss, (bx + r) * ss, (by + r) * ss], fill=col255(tone, rng.uniform(0.15, 0.32)))

    b_rgb, b_a = shapes(h, w, bokeh, ss=1)
    img = screen(img, blur(b_rgb, 3.5), blur(b_a, 3.5))
    return vignette(img, 0.3)


def starry_sky(rng):
    w, h = 1200, 900
    img = vgrad(h, w, [(0, '#02040b'), (0.55, '#0a1124'), (0.78, '#1d1d3a'), (0.86, '#3b2d4a'), (1, '#3b2d4a')])
    y, x = coords(h, w)
    d = (x / w - 0.18) * 0.62 + (y / h - 0.0) * -0.78 + 0.32
    band = np.exp(-(d / 0.11) ** 2)
    clouds = fbm(h, w, rng, 120, octaves=6)
    dust = smoothstep(0.52, 0.7, fbm(h, w, rng, 60, octaves=5, stretch=(1.5, 1)))
    milky = band * (0.35 + clouds * 0.9) * (1 - dust * 0.75)
    img = screen(img, mix(rgb('#9fb2e6'), rgb('#f0dcc4'), smoothstep(0.4, 1.0, band)), np.clip(milky * 0.6, 0, 1))
    s, color = stars(h, w, rng, 5200, weight=0.35 + band * 0.65)
    img = screen(img, color, s)
    img = screen(img, '#8f6a9e', smoothstep(h * 0.6, h * 0.86, y) * 0.18)
    ridge = h * 0.86 - fbm1d(w, rng, 360, ridged=True) * h * 0.12 - fbm1d(w, rng, 60) * h * 0.02
    img = mix(img, rgb('#05060c'), below(h, w, ridge, 1.0))

    def tree(draw, ss):
        conifers(draw, ss, rng, ridge + 6, 70, h * 0.06, col255('#05060c'), x_range=(w * 0.55, w))

    t_rgb, t_a = shapes(h, w, tree)
    img = mix(img, t_rgb, t_a)
    return vignette(img, 0.3)


def bare_tree(draw, ss, rng, x0, y0, length, width, color):
    def grow(px, py, angle, length, width, depth):
        nx = px + math.cos(angle) * length
        ny = py + math.sin(angle) * length
        draw.line([(px * ss, py * ss), (nx * ss, ny * ss)], fill=color, width=max(1, int(width * ss)))
        if depth == 0:
            return
        for turn in (-0.42, 0.36, 0.0) if depth > 3 else (-0.5, 0.45):
            grow(nx, ny, angle + turn + rng.uniform(-0.2, 0.2), length * rng.uniform(0.6, 0.76), width * 0.66, depth - 1)

    grow(x0, y0, -math.pi / 2 + rng.uniform(-0.05, 0.05), length, width, 7)


def snow_field(rng):
    w, h = 1200, 900
    y0 = h * 0.56
    img = vgrad(h, w, [(0, '#6f83c2'), (0.3, '#b49ac0'), (0.48, '#f3b8b4'), (0.56, '#ffd7ad'), (1, '#ffd7ad')])
    y, x = coords(h, w)
    img = screen(img, '#ffe2b8', glow(h, w, w * 0.7, y0, h * 0.18) * 0.7)
    line = np.full(w, y0, np.float32)

    def forest(draw, ss):
        conifers(draw, ss, rng, line + 2, 380, h * 0.05, col255('#5a5476'))

    f_rgb, f_a = shapes(h, w, forest)
    img = mix(img, f_rgb, f_a)
    drift = fbm(h, w, rng, 160, octaves=5, stretch=(5, 1))
    depth = np.clip((y - y0) / (h - y0), 0, 1)
    snow = mix(rgb('#f6e1e4'), rgb('#a9bbe0'), depth ** 0.9)
    snow = snow * (0.93 + 0.14 * drift)[..., None]
    snow = screen(snow, '#ffd9b8', glow(h, w, w * 0.7, y0, h * 0.25) * 0.4)
    img = mix(img, snow, (y >= y0 + 2).astype(np.float32))
    glitter = (rng.random((h, w)) > 0.9985) * (y > y0 + 10)
    img = screen(img, '#ffffff', blur(glitter.astype(np.float32), 0.6) * 2.5)

    def trees(draw, ss):
        bare_tree(draw, ss, rng, w * 0.2, h * 0.86, h * 0.14, 9, col255('#3a3048'))
        bare_tree(draw, ss, rng, w * 0.31, h * 0.8, h * 0.09, 6, col255('#4a4058'))

    t_rgb, t_a = shapes(h, w, trees)
    img = mix(img, t_rgb, t_a)
    shadow = smoothstep(4, 0, np.abs(y - (h * 0.86 + (x - w * 0.2) * 0.12))) * smoothstep(w * 0.2, w * 0.42, x) * smoothstep(w * 0.7, w * 0.42, x)
    img = mix(img, img * 0.82, blur(shadow, 3) * 0.6)
    return vignette(img, 0.25)


def dusk_clouds(rng):
    w, h = 1200, 900
    img = vgrad(h, w, [(0, '#33508f'), (0.3, '#7a6aa6'), (0.55, '#d98a9b'), (0.75, '#f7ae6f'), (1, '#f7ae6f')])
    y, x = coords(h, w)
    sx, sy = w * 0.3, h * 0.82
    img = screen(img, '#ffd08a', glow(h, w, sx, sy, h * 0.35) * 0.5)
    clouds = fbm(h, w, rng, 260, octaves=7, stretch=(2.2, 1))
    alpha = smoothstep(0.47, 0.66, clouds) * smoothstep(h * 0.75, h * 0.55, y)
    under = fbm(h, w, rng, 70, octaves=4)
    lit = mix(rgb('#6d5b8e'), rgb('#ffb486'), np.clip(smoothstep(h * 0.1, h * 0.7, y) * 0.8 + (under - 0.5) * 0.4, 0, 1))
    edge = smoothstep(0.5, 0.56, clouds) * smoothstep(0.62, 0.56, clouds)
    lit = screen(lit, '#ffd9a8', blur(edge, 3) * 0.25)
    img = mix(img, lit, alpha)
    skyline = np.full(w, h * 0.86, np.float32)

    def town(draw, ss):
        cursor = -20
        body = col255('#2a2236')
        while cursor < w + 20:
            bw = rng.uniform(50, 120)
            wall = h * 0.86 - rng.uniform(25, 110)
            roof = rng.uniform(12, 34)
            draw.rectangle([cursor * ss, wall * ss, (cursor + bw) * ss, h * ss], fill=body)
            if rng.random() < 0.75:
                draw.polygon([((cursor - 6) * ss, wall * ss), ((cursor + bw / 2) * ss, (wall - roof) * ss), ((cursor + bw + 6) * ss, wall * ss)], fill=body)
            if rng.random() < 0.5:
                wx = cursor + rng.uniform(10, bw - 24)
                draw.rectangle([wx * ss, (wall + 12) * ss, (wx + 12) * ss, (wall + 26) * ss], fill=col255('#ffcf7a', 0.85))
            cursor += bw + rng.uniform(0, 12)
        for px in (w * 0.18, w * 0.63, w * 1.05):
            draw.line([(px * ss, h * 0.5 * ss), (px * ss, h * ss)], fill=body, width=7 * ss)
            draw.line([((px - 30) * ss, h * 0.53 * ss), ((px + 30) * ss, h * 0.53 * ss)], fill=body, width=4 * ss)
        for lift in (0.0, 0.02, 0.045):
            for a, b in ((w * 0.18, w * 0.63), (w * 0.63, w * 1.05), (-w * 0.2, w * 0.18)):
                points = []
                for k in range(41):
                    t = k / 40
                    px = a + (b - a) * t
                    py = h * (0.535 + lift) + math.sin(t * math.pi) * h * 0.05
                    points.append((px * ss, py * ss))
                draw.line(points, fill=body, width=2 * ss)

    t_rgb, t_a = shapes(h, w, town)
    img = mix(img, t_rgb, t_a)
    del skyline
    return vignette(img, 0.25)


SCENES = {
    'sunset-sea': sunset_sea,
    'beach-morning': beach_morning,
    'summer-clouds': summer_clouds,
    'mountain-ridge': mountain_ridge,
    'snow-mountain': snow_mountain,
    'mountain-lake': mountain_lake,
    'misty-hills': misty_hills,
    'flower-field': flower_field,
    'autumn-leaves': autumn_leaves,
    'autumn-hill': autumn_hill,
    'night-sea': night_sea,
    'city-lights': city_lights,
    'starry-sky': starry_sky,
    'snow-field': snow_field,
    'dusk-clouds': dusk_clouds,
}


def save(name, img, seed):
    rng = np.random.default_rng(seed + 9999)
    # 帯状のむらが出ないよう、ごく小さなゆらぎを足してから 8 ビットにする
    dither = rng.random(img.shape, dtype=np.float32) - rng.random(img.shape, dtype=np.float32)
    data = np.clip(img * 255 + dither, 0, 255).astype(np.uint8)
    picture = Image.fromarray(data, 'RGB')
    OUT.mkdir(parents=True, exist_ok=True)
    picture.save(OUT / f'{name}.jpg', quality=QUALITY, optimize=True, progressive=True)
    scale = THUMB_SIDE / max(picture.size)
    thumb = picture.resize((round(picture.width * scale), round(picture.height * scale)), Image.LANCZOS)
    thumb.save(OUT / f'{name}-thumb.jpg', quality=THUMB_QUALITY, optimize=True, progressive=True)


def main(names):
    for index, (name, scene) in enumerate(SCENES.items()):
        if names and name not in names:
            continue
        seed = 20261216 + index * 101
        img = scene(np.random.default_rng(seed))
        save(name, np.clip(img, 0, 1), seed)
        full = (OUT / f'{name}.jpg').stat().st_size
        thumb = (OUT / f'{name}-thumb.jpg').stat().st_size
        print(f'{name}: {full // 1024} KB + {thumb // 1024} KB')
    total = sum(path.stat().st_size for path in OUT.glob('*.jpg'))
    print(f'合計 {total / 1024 / 1024:.2f} MB')


if __name__ == '__main__':
    main(sys.argv[1:])
