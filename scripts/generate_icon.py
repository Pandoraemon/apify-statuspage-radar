#!/usr/bin/env python3
"""
Pure-Python zero-dependency SDF anti-aliased 256x256 Apify Store icon generator.
Generates:
1. apify-statuspage-radar/assets/icon-256.png (Emerald/Teal Radar Pulse Icon)
2. apify-vendor-auditor/assets/icon-256.png   (Royal Blue Trust Shield Check Icon)
"""

import math
import os
import struct
import zlib

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PARENT = os.path.dirname(ROOT)


def write_png(path, width, height, rgba_bytes):
    def chunk(tag, data):
        crc = zlib.crc32(tag + data) & 0xFFFFFFFF
        return struct.pack("!I", len(data)) + tag + data + struct.pack("!I", crc)

    rows = bytearray()
    stride = width * 4
    for y in range(height):
        rows.append(0)
        rows.extend(rgba_bytes[y * stride : (y + 1) * stride])

    ihdr = struct.pack("!IIBBBBB", width, height, 8, 6, 0, 0, 0)
    png = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", zlib.compress(bytes(rows), 9)) + chunk(b"IEND", b"")
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "wb") as f:
        f.write(png)


def clamp(v, lo=0.0, hi=1.0):
    return lo if v < lo else (hi if v > hi else v)


def blend(dst, src, alpha):
    a = clamp(alpha)
    return (
        dst[0] * (1.0 - a) + src[0] * a,
        dst[1] * (1.0 - a) + src[1] * a,
        dst[2] * (1.0 - a) + src[2] * a,
        clamp(dst[3] + a * (1.0 - dst[3])),
    )


def sdf_round_rect(px, py, cx, cy, hw, hh, r):
    dx = abs(px - cx) - (hw - r)
    dy = abs(py - cy) - (hh - r)
    return math.hypot(max(dx, 0.0), max(dy, 0.0)) + min(max(dx, dy), 0.0) - r


def sdf_segment(px, py, ax, ay, bx, by):
    pax, pay = px - ax, py - ay
    bax, bay = bx - ax, by - ay
    h = clamp((pax * bax + pay * bay) / (bax * bax + bay * bay + 1e-12))
    return math.hypot(pax - bax * h, pay - bay * h)


def render_radar_icon(size=256):
    buf = bytearray(size * size * 4)
    aa = 1.4 / size
    for y in range(size):
        for x in range(size):
            u = (x + 0.5) / size
            v = (y + 0.5) / size
            d_bg = sdf_round_rect(u, v, 0.5, 0.5, 0.46, 0.46, 0.20)
            bg_a = clamp(0.5 - d_bg / aa)
            if bg_a <= 0:
                continue

            t = clamp(u * 0.5 + v * 0.65)
            col = (
                6.0 * (1 - t) + 15.0 * t,
                95.0 * (1 - t) + 23.0 * t,
                70.0 * (1 - t) + 42.0 * t,
                bg_a,
            )

            # Concentric radar rings
            r = math.hypot(u - 0.5, v - 0.5)
            for ring_r in (0.31, 0.20):
                ring_d = abs(r - ring_r) - 0.012
                ring_a = clamp(0.5 - ring_d / aa)
                if ring_a > 0:
                    col = blend(col, (52.0, 211.0, 153.0, 1.0), ring_a * 0.45 * bg_a)

            # Heartbeat / uptime pulse polyline across center
            pts = [
                (0.17, 0.52),
                (0.32, 0.52),
                (0.39, 0.31),
                (0.49, 0.69),
                (0.58, 0.40),
                (0.66, 0.52),
                (0.83, 0.52),
            ]
            d_pulse = 1.0
            for i in range(len(pts) - 1):
                d_pulse = min(d_pulse, sdf_segment(u, v, pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1]))
            pulse_a = clamp(0.5 - (d_pulse - 0.026) / aa)
            if pulse_a > 0:
                col = blend(col, (255.0, 255.0, 255.0, 1.0), pulse_a * bg_a)

            # Live green status indicator dot at top-right
            d_dot = math.hypot(u - 0.76, v - 0.25) - 0.055
            dot_a = clamp(0.5 - d_dot / aa)
            if dot_a > 0:
                col = blend(col, (74.0, 222.0, 128.0, 1.0), dot_a * bg_a)

            idx = (y * size + x) * 4
            buf[idx] = int(clamp(col[0], 0, 255))
            buf[idx + 1] = int(clamp(col[1], 0, 255))
            buf[idx + 2] = int(clamp(col[2], 0, 255))
            buf[idx + 3] = int(clamp(col[3] * 255.0, 0, 255))
    return bytes(buf)


def render_shield_icon(size=256):
    buf = bytearray(size * size * 4)
    aa = 1.4 / size
    for y in range(size):
        for x in range(size):
            u = (x + 0.5) / size
            v = (y + 0.5) / size
            d_bg = sdf_round_rect(u, v, 0.5, 0.5, 0.46, 0.46, 0.20)
            bg_a = clamp(0.5 - d_bg / aa)
            if bg_a <= 0:
                continue

            t = clamp(u * 0.45 + v * 0.7)
            col = (
                29.0 * (1 - t) + 13.0 * t,
                78.0 * (1 - t) + 148.0 * t,
                216.0 * (1 - t) + 136.0 * t,
                bg_a,
            )

            # Clean white rounded shield body
            ax = abs(u - 0.5)
            # Taper width toward bottom
            taper = max(0.0, (v - 0.48) * 0.72)
            in_shield_x = ax - (0.26 - taper)
            in_shield_top = 0.21 - v
            in_shield_bot = v - 0.80
            d_shield = max(in_shield_x, in_shield_top, in_shield_bot)
            # Soften corners
            sh_a = clamp(0.5 - d_shield / (aa * 2.2))
            if sh_a > 0:
                col = blend(col, (255.0, 255.0, 255.0, 1.0), sh_a * 0.96 * bg_a)

            # Checkmark inside shield
            d_chk = min(
                sdf_segment(u, v, 0.38, 0.50, 0.47, 0.59),
                sdf_segment(u, v, 0.47, 0.59, 0.64, 0.40),
            )
            chk_a = clamp(0.5 - (d_chk - 0.032) / aa)
            if chk_a > 0:
                col = blend(col, (29.0, 78.0, 216.0, 1.0), chk_a * bg_a)

            idx = (y * size + x) * 4
            buf[idx] = int(clamp(col[0], 0, 255))
            buf[idx + 1] = int(clamp(col[1], 0, 255))
            buf[idx + 2] = int(clamp(col[2], 0, 255))
            buf[idx + 3] = int(clamp(col[3] * 255.0, 0, 255))
    return bytes(buf)


def main():
    p2 = os.path.join(ROOT, "assets", "icon-256.png")
    write_png(p2, 256, 256, render_radar_icon(256))
    print("✅ Generated Actor #2 icon:", p2)

    p1 = os.path.join(PARENT, "apify-vendor-auditor", "assets", "icon-256.png")
    if os.path.isdir(os.path.join(PARENT, "apify-vendor-auditor")):
        write_png(p1, 256, 256, render_shield_icon(256))
        print("✅ Generated Actor #1 icon:", p1)


if __name__ == "__main__":
    main()
