"""Builds every Flintom logo file from one definition.
Run: python3 scripts/brand.py node_modules/@fontsource/ibm-plex-serif/files/ibm-plex-serif-latin-500-normal.woff2"""
import math, sys, json, io
from fontTools.ttLib import TTFont
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.pens.boundsPen import BoundsPen
import cairosvg

NAVY, WHITE = "#0B1B33", "#FFFFFF"
GREEN = "#4CC38A"   # light green: the top dot (the gap being filled) and the centre dot
accent_for = lambda dot_color: GREEN
ROOT = "/home/claude/flintom"

def ring(outer_n, outer_r, inner_n, inner_r, centre_r):
    """The refill ring on a 64-unit square: an outer ring (its top dot and the centre are green), an inner ring, a centre dot."""
    dots = []
    for i in range(outer_n):
        a = -math.pi / 2 + 2 * math.pi * i / outer_n
        dots.append((round(32 + 24 * math.cos(a), 2), round(32 + 24 * math.sin(a), 2), outer_r))
    for i in range(inner_n):
        a = 2 * math.pi * i / inner_n
        dots.append((round(32 + 13 * math.cos(a), 2), round(32 + 13 * math.sin(a), 2), inner_r))
    return dots[1:], [dots[0], (32, 32, centre_r)]   # (navy dots, the green dots: top and centre)

FULL, ACC_FULL = ring(18, 3.3, 10, 2.2, 3.0)     # the chosen mark
SMALL, ACC_SMALL = ring(12, 4.4, 6, 3.2, 3.8)    # fewer, bigger dots for 32px and under
MARK_K, GAP_K = 1.55, 0.36                    # mark height and gap, in multiples of the wordmark height
def mark_svg(dots, acc, dot_color, size=None, bg=None, pad=0):
    s = 64 + 2 * pad
    body = "".join(f'<circle cx="{x+pad}" cy="{y+pad}" r="{r}" fill="{dot_color}"/>' for x, y, r in dots)
    body += "".join(f'<circle cx="{x+pad}" cy="{y+pad}" r="{r}" fill="{accent_for(dot_color)}"/>' for x, y, r in acc)
    if bg: body = f'<rect width="{s}" height="{s}" rx="{s*0.22:.1f}" fill="{bg}"/>' + body
    wh = f' width="{size}" height="{size}"' if size else ""
    return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {s} {s}"{wh}>{body}</svg>'

# Wordmark: "Flintom" in IBM Plex Serif Medium (the app's title font), outlined so it looks the same everywhere.
font = TTFont(sys.argv[1])
gs = font.getGlyphSet(); cmap = font.getBestCmap(); upm = font["head"].unitsPerEm
def top(ch):
    bp = BoundsPen(gs); gs[cmap[ord(ch)]].draw(bp); return bp.bounds[3]
cap = max(top(ch) for ch in "Flintom")  # tallest letter, so ascenders aren't clipped
x = 0; parts = []
track = -upm * 0.005
for ch in "Flintom":
    g = cmap[ord(ch)]
    pen = SVGPathPen(gs)
    gs[g].draw(TransformPen(pen, (1, 0, 0, -1, x, cap)))
    parts.append(pen.getCommands())
    x += gs[g].width + track
word_w = x - track
WORD_PATH = " ".join(parts)
WORD_VIEW = (round(word_w), cap)

def logo_svg(dot_color, text_color, height=None):
    """Mark + wordmark side by side."""
    m = cap * MARK_K; gap = cap * GAP_K; scale = m / 64
    w = m + gap + word_w
    dots = "".join(f'<circle cx="{x*scale:.1f}" cy="{y*scale:.1f}" r="{r*scale:.1f}" fill="{dot_color}"/>' for x, y, r in FULL)
    dots += "".join(f'<circle cx="{ax*scale:.1f}" cy="{ay*scale:.1f}" r="{ar*scale:.1f}" fill="{accent_for(dot_color)}"/>' for ax, ay, ar in ACC_FULL)
    word = f'<path transform="translate({m+gap:.0f} {(m-cap)/2:.0f})" d="{WORD_PATH}" fill="{text_color}"/>'
    hw = f' height="{height}" width="{round(height*w/m)}"' if height else ""
    return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w:.0f} {m:.0f}"{hw}>{dots}{word}</svg>'

files = {
    "public/brand/flintom-mark.svg": mark_svg(FULL, ACC_FULL, NAVY),
    "public/brand/flintom-mark-white.svg": mark_svg(FULL, ACC_FULL, WHITE),
    "public/brand/flintom-mark-small.svg": mark_svg(SMALL, ACC_SMALL, NAVY),
    "public/brand/flintom-logo.svg": logo_svg(NAVY, NAVY),
    "public/brand/flintom-logo-white.svg": logo_svg(WHITE, WHITE),
    "public/brand/flintom-icon.svg": mark_svg(SMALL, ACC_SMALL, WHITE, bg=NAVY, pad=10),
}
for p, s in files.items(): open(f"{ROOT}/{p}", "w").write(s)

def png(svg, path, w, h=None):
    cairosvg.svg2png(bytestring=svg.encode(), write_to=f"{ROOT}/{path}", output_width=w, output_height=h or w)
icon_big = mark_svg(FULL, ACC_FULL, WHITE, bg=NAVY, pad=12)      # 180px and up: the full ring
icon_small = mark_svg(SMALL, ACC_SMALL, WHITE, bg=NAVY, pad=8)   # browser tab: the lighter ring
maskable = mark_svg(FULL, ACC_FULL, WHITE, bg=None, pad=34).replace('<svg ', '<svg style="background:#0B1B33" ').replace('viewBox="0 0 132 132">', f'viewBox="0 0 132 132"><rect width="132" height="132" fill="{NAVY}"/>')
png(icon_small, "app/icon.png", 64)
png(icon_big, "app/apple-icon.png", 180)
png(icon_big, "public/icon-192.png", 192)
png(icon_big, "public/icon-512.png", 512)
png(maskable, "public/icon-maskable-512.png", 512)
lw = round(64 * (cap * MARK_K + cap * GAP_K + word_w) / (cap * MARK_K))
png(logo_svg(NAVY, NAVY), "public/brand/flintom-logo.png", lw * 4, 256)          # for emails (SVG isn't safe in mail)
png(logo_svg(WHITE, WHITE), "public/brand/flintom-logo-white.png", lw * 4, 256)

# The same geometry for the app's React logo and the PO PDF.
ts = f"""// Generated by scripts/brand.py. Edit that script, not this file: every logo comes from it.
export const BRAND = {{ navy: "{NAVY}", accent: "{GREEN}" }};
/** The refill ring: navy dots as [x, y, r] on a 64-unit square. */
export const MARK_DOTS: [number, number, number][] = {json.dumps([list(d) for d in FULL])};
/** Fewer, bigger dots for 32px and under. */
export const MARK_DOTS_SMALL: [number, number, number][] = {json.dumps([list(d) for d in SMALL])};
/** The light-green dots (the top one, the gap being filled, and the centre), each [x, y, r]. */
export const ACCENT: {{ full: [number, number, number][]; small: [number, number, number][] }} = {{ full: {json.dumps([list(d) for d in ACC_FULL])}, small: {json.dumps([list(d) for d in ACC_SMALL])} }};
/** In the lockup the mark is {MARK_K}x the wordmark's cap height, with a {GAP_K}x gap. */
export const LOCKUP = {{ mark: {MARK_K}, gap: {GAP_K} }};
/** "Flintom" outlined in IBM Plex Serif Medium, in font units: viewBox 0 0 {WORD_VIEW[0]} {WORD_VIEW[1]} (height = tallest letter). */
export const WORDMARK = {{ width: {WORD_VIEW[0]}, height: {WORD_VIEW[1]}, d: {json.dumps(WORD_PATH)} }};
"""
open(f"{ROOT}/lib/brand.ts", "w").write(ts)
print("full", len(FULL), "small", len(SMALL), "word", WORD_VIEW)
