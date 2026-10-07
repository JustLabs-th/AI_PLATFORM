# Center-line distance prototype (2026-10-02)

Throwaway prototype behind ADR 009 (`docs/decisions/009-image-measure-node.md`). It validates the
line-finding maths on real `sizemark-ocr-tl5` snapshots before the native `line_distance`
operation is built. The production node uses model-1 character boxes for the text center. This
script only approximates them with bright blobs, so its text/distance numbers are rough.

## Data

- **Images:** 40 snapshot JPEGs (1600×1120) from `event_evidence` of `sizemark-ocr-tl5`, one per
  distinct OCR text, sampled 09-25 → 10-02. Images are factory data and are **not** committed.
- **To reproduce:** download any snapshots into `cl/` next to the script and run
  `python line_distance_proto.py`. It writes `results.json` and overlays to `out/`.

## Algorithm (as specified in ADR 009)

1. **Ridge response:** `R(y) = V(y) − (V(y−4) + V(y+4)) / 2`, counted only on low-saturation
   pixels (white, not the orange line).
2. **Per strip:** 16 vertical strips in a 25–75% height band. For each, take the row of the max
   mean `R`, then refine to sub-pixel with a parabola.
3. **Line fit:** least squares `y = k·x + b`, drop strips more than 6 px off, refit.
   `angle = atan(k)`.
4. **Distance:** `d_px = (k·cx − cy + b) / √(k² + 1)` from the reference center to the line.

## Results

| Measure | Value |
|---|---|
| Line found | 39 / 40 |
| Fit residual | mean 0.12 px, max < 1 px |
| Line y (of 1120) | 538–578 px, std 6.4. The line moves between tyres, so it is found per frame. |
| Tilt | 0.58°–1.10°, consistent camera mounting tilt, so the distance is perpendicular |
| Character height (blob estimate) | median 30 px |
| Line → text center (blob estimate) | median 46.6 px (≈ 1.25 character heights) |

## Failures to handle in the node

- **Image 15:** a blue colour cast. The fixed saturation limit rejected the line; an adaptive
  limit then fitted a wrong line from one strip (17°). The node must enforce a minimum number of
  agreeing strips and the max tilt, and return `found=false`.
- **Orange line:** a second, saturated line appears below the white one on some tyres. The
  low-saturation gate rejects it.
- **Glare:** reflection streaks appear above the text. The strip voting with outlier rejection
  ignores them.
