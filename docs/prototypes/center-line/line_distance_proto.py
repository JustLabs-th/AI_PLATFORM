"""Prototype: find the white center line and the text center above it.

Line: white = bright AND low saturation (rejects the orange/yellow line), thin
horizontal ridge. Measured in 16 column strips; a robust line fit over the
strips gives position + tilt, so a partially hidden line still works.
Text: in the real node the character boxes come from model-1. Here they are
approximated by bright connected components above the line.
"""
import glob, json, math, os, sys
import cv2
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
STRIPS = 16


def find_line(img):
    h, w = img.shape[:2]
    hsv = cv2.cvtColor(img, cv2.COLOR_BGR2HSV)
    v = hsv[:, :, 2].astype(np.float32)
    s = hsv[:, :, 1].astype(np.float32)
    # Thin-ridge response: brighter than the rows 4 px above and below.
    ridge = np.clip(v - 0.5 * (np.roll(v, 4, 0) + np.roll(v, -4, 0)), 0, None)
    white = ridge * (s < 60)                       # low saturation only
    band = slice(int(h * 0.25), int(h * 0.75))      # search band
    xs, ys, scores = [], [], []
    for i in range(STRIPS):
        x0, x1 = i * w // STRIPS, (i + 1) * w // STRIPS
        profile = white[band, x0:x1].mean(axis=1)
        peak = int(np.argmax(profile))
        if profile[peak] < 25:                     # no line in this strip
            continue
        # sub-pixel peak (parabola through 3 samples)
        if 0 < peak < len(profile) - 1:
            a, b, c = profile[peak - 1], profile[peak], profile[peak + 1]
            den = a - 2 * b + c
            peak = peak + (0.5 * (a - c) / den if den != 0 else 0)
        xs.append((x0 + x1) / 2); ys.append(peak + band.start); scores.append(float(profile[int(round(peak))]))
    if len(xs) < STRIPS // 2:
        return None
    xs, ys = np.array(xs), np.array(ys)
    # robust fit: drop strips > 6 px from the median line, refit
    k, b = np.polyfit(xs, ys, 1)
    keep = np.abs(ys - (k * xs + b)) < 6
    if keep.sum() >= STRIPS // 2:
        k, b = np.polyfit(xs[keep], ys[keep], 1)
    resid = np.abs(ys[keep] - (k * xs[keep] + b))
    return {
        "y_center_px": float(k * (w / 2) + b), "slope": float(k),
        "angle_deg": math.degrees(math.atan(k)), "strips_used": int(keep.sum()),
        "resid_px": float(resid.mean()) if len(resid) else 0.0,
        "line_fn": (float(k), float(b)),
    }


def find_text(img, line):
    """Bright blobs above the line, sized like characters."""
    h, w = img.shape[:2]
    k, b = line["line_fn"]
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    y_line = int(line["y_center_px"])
    top = max(0, y_line - 140)
    roi = gray[top:y_line - 6]
    _, mask = cv2.threshold(roi, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)
    n, _, stats, cents = cv2.connectedComponentsWithStats(mask)
    chars = []
    for i in range(1, n):
        x, y, cw, ch, area = stats[i]
        if 18 <= ch <= 90 and 6 <= cw <= 70 and area > 60:
            chars.append((x, y + top, cw, ch))
    if len(chars) < 3:
        return None
    hs = np.array([c[3] for c in chars])
    med_h = np.median(hs)
    chars = [c for c in chars if abs(c[3] - med_h) < 0.35 * med_h]   # same-height glyphs
    if len(chars) < 3:
        return None
    centers_y = np.array([c[1] + c[3] / 2 for c in chars])
    centers_x = np.array([c[0] + c[2] / 2 for c in chars])
    text_cy = float(np.median(centers_y))
    text_cx = float(np.median(centers_x))
    # perpendicular distance from text center to the fitted line
    dist = (k * text_cx - text_cy + b) / math.sqrt(k * k + 1)
    return {"n_chars": len(chars), "char_h_px": float(np.median([c[3] for c in chars])),
            "text_cy_px": text_cy, "text_cx_px": text_cx, "distance_px": float(dist), "boxes": chars}


def main():
    files = sorted(glob.glob(os.path.join(HERE, "cl", "*.jpg")))
    rows = []
    os.makedirs(os.path.join(HERE, "out"), exist_ok=True)
    for f in files:
        img = cv2.imread(f)
        name = os.path.basename(f)[:-4]
        line = find_line(img)
        text = find_text(img, line) if line else None
        rows.append({"img": name, "line": {k: v for k, v in (line or {}).items() if k != "line_fn"},
                     "text": {k: v for k, v in (text or {}).items() if k != "boxes"}})
        vis = img.copy()
        if line:
            k, b = line["line_fn"]
            cv2.line(vis, (0, int(b)), (img.shape[1], int(k * img.shape[1] + b)), (0, 0, 255), 2)
        if text:
            for (x, y, cw, ch) in text["boxes"]:
                cv2.rectangle(vis, (x, y), (x + cw, y + ch), (0, 255, 0), 2)
            cv2.circle(vis, (int(text["text_cx_px"]), int(text["text_cy_px"])), 8, (255, 0, 255), -1)
        cv2.imwrite(os.path.join(HERE, "out", name + ".jpg"), cv2.resize(vis, (800, 560)))
    json.dump(rows, open(os.path.join(HERE, "results.json"), "w"), indent=1)
    found_line = [r for r in rows if r["line"]]
    found_text = [r for r in rows if r["text"]]
    ys = np.array([r["line"]["y_center_px"] for r in found_line])
    angs = np.array([r["line"]["angle_deg"] for r in found_line])
    res = np.array([r["line"]["resid_px"] for r in found_line])
    d = np.array([r["text"]["distance_px"] for r in found_text])
    chh = np.array([r["text"]["char_h_px"] for r in found_text])
    print(f"images: {len(rows)} | line found: {len(found_line)} | text found: {len(found_text)}")
    print(f"line y (px of 1120): min {ys.min():.1f}  max {ys.max():.1f}  std {ys.std():.1f}")
    print(f"line angle (deg): min {angs.min():.3f}  max {angs.max():.3f}")
    print(f"line fit residual (px): mean {res.mean():.2f}  max {res.max():.2f}")
    print(f"char height (px): median {np.median(chh):.1f}  min {chh.min():.1f}  max {chh.max():.1f}")
    print(f"distance line->text center (px): median {np.median(d):.1f}  min {d.min():.1f}  max {d.max():.1f}  std {d.std():.2f}")
    print(f"distance in char heights: median {np.median(d/chh):.2f}  min {(d/chh).min():.2f}  max {(d/chh).max():.2f}")
    missing = [r["img"] for r in rows if not r["line"] or not r["text"]]
    print("missing:", missing)


if __name__ == "__main__":
    main()
