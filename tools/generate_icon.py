import binascii
import struct
import zlib
from pathlib import Path


SIZE = 128
SCALE = 4
# 从上往下绘制书签、书页和透光的封面。
LAYERS = [
    ([(85, 30), (97, 26), (97, 61), (91, 57), (85, 65)], (104, 66, 220), (142, 88, 239)),
    ([(68, 42), (96, 25), (101, 25), (101, 79), (97, 82), (68, 98)], (255, 255, 255), (231, 239, 255)),
    ([(27, 29), (47, 34), (60, 43), (60, 98), (44, 87), (27, 82)], (255, 255, 255), (186, 209, 255)),
    ([(17, 42), (39, 48), (59, 65), (59, 101), (36, 94), (17, 92)], (165, 190, 255), (132, 165, 255)),
    ([(69, 61), (109, 40), (111, 42), (111, 89), (108, 92), (91, 94), (69, 101)], (227, 192, 255), (182, 157, 255)),
]


def inside_polygon(x, y, polygon):
    inside = False
    previous = polygon[-1]
    for current in polygon:
        x1, y1 = previous
        x2, y2 = current
        if (y1 > y) != (y2 > y):
            boundary = (x2 - x1) * (y - y1) / (y2 - y1) + x1
            if x < boundary:
                inside = not inside
        previous = current
    return inside


def inside_rounded_square(x, y):
    radius = 33
    if radius <= x < SIZE - radius or radius <= y < SIZE - radius:
        return 0 <= x < SIZE and 0 <= y < SIZE
    center_x = radius if x < radius else SIZE - radius
    center_y = radius if y < radius else SIZE - radius
    return (x - center_x) ** 2 + (y - center_y) ** 2 <= radius ** 2


def blend(a, b, amount):
    t = max(0, min(1, amount))
    return tuple(v * (1 - t) + w * t for v, w in zip(a, b))


def color(x, y):
    for polygon, top, bottom in LAYERS:
        if inside_polygon(x, y, polygon):
            return blend(top, bottom, (y - 34) / 62)
    base = blend((140, 135, 255), (69, 37, 182), (x + 1.7 * y) / 288)
    base = blend(base, (71, 173, 255), 0.58 - ((x - 9) ** 2 + (y - 5) ** 2) / 5300)
    return blend(base, (194, 106, 255), 0.7 - ((x - 123) ** 2 + (y - 34) ** 2) / 5700)


def pixel(x, y):
    samples = []
    for sy in range(SCALE):
        for sx in range(SCALE):
            px = x + (sx + 0.5) / SCALE
            py = y + (sy + 0.5) / SCALE
            if inside_rounded_square(px, py):
                samples.append(color(px, py))
    if not samples:
        return (0, 0, 0, 0)
    rgb = tuple(round(sum(channel) / len(samples)) for channel in zip(*samples))
    return (*rgb, round(255 * len(samples) / (SCALE * SCALE)))


def chunk(kind, data):
    return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", binascii.crc32(kind + data) & 0xFFFFFFFF)


def main():
    rows = []
    for y in range(SIZE):
        row = bytearray([0])
        for x in range(SIZE):
            row.extend(pixel(x, y))
        rows.append(bytes(row))
    png = b"\x89PNG\r\n\x1a\n"
    png += chunk(b"IHDR", struct.pack(">IIBBBBB", SIZE, SIZE, 8, 6, 0, 0, 0))
    png += chunk(b"IDAT", zlib.compress(b"".join(rows), 9))
    png += chunk(b"IEND", b"")
    target = Path(__file__).resolve().parents[1] / "extension" / "icon.png"
    target.write_bytes(png)
    print(target)


if __name__ == "__main__":
    main()
