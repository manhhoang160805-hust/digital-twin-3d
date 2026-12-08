"""Compare detector input sizes on the six gallery photos and clips bundled with Spatial Lab.

Run with the local-server dependencies installed. Uses only local media and the
project's YOLO weights. Each configuration receives exactly the same JPEG bytes.
"""
import argparse
import math
import statistics
import sys
from pathlib import Path

import cv2

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "local-server"))
import app as server

GALLERY = {"office-meeting": 4, "living-room-mixed": 3, "desk-side-profile": 1,
           "classroom-rows": 5, "high-angle-cctv": 3, "back-oblique-lounge": 3}


def jpeg(frame):
    h, w = frame.shape[:2]
    if w > 640:
        frame = cv2.resize(frame, (640, round(h * 640 / w)), interpolation=cv2.INTER_AREA)
    ok, data = cv2.imencode(".jpg", frame, [cv2.IMWRITE_JPEG_QUALITY, 85])
    if not ok:
        raise RuntimeError("JPEG encoding failed")
    return data.tobytes()


def samples():
    directory = ROOT / "dist" / "samples"
    for stem, count in GALLERY.items():
        yield stem, count, jpeg(cv2.imread(str(directory / (stem + ".jpg"))))
    for path in sorted(directory.glob("*.mp4")):
        cap = cv2.VideoCapture(str(path))
        try:
            frames = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
            for i in range(12):
                index = math.floor((i + .5) * frames / 12)
                cap.set(cv2.CAP_PROP_POS_FRAMES, index)
                ok, frame = cap.read()
                if not ok:
                    raise RuntimeError(f"Cannot read {path.name} frame {index}")
                yield path.stem, None, jpeg(frame)
        finally:
            cap.release()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--sizes", type=int, nargs="+", default=[640, 480])
    args = parser.parse_args()
    inputs = list(samples())
    if server.publisher.enabled:
        parser.error("Run the offline comparison with external telemetry disabled.")
    for size in args.sizes:
        server.IMG_SIZE = size
        server.engine.predict(inputs[0][2])  # warm up outside the measured samples
        timings, errors, counts = [], [], {}
        for name, expected, raw in inputs:
            result = server.engine.predict(raw)
            n = sum(d["class"] == "person" for d in result["detections"])
            counts.setdefault(name, []).append(n)
            timings.append(result["inference_ms"])
            if expected is not None:
                errors.append(abs(n - expected))
        print(f"size={size} device={server.engine.device} n={len(inputs)} "
              f"gallery_exact={errors.count(0)}/{len(errors)} gallery_MAE={statistics.mean(errors):.2f} "
              f"warm_median_ms={statistics.median(timings):.1f} "
              f"warm_p95_ms={sorted(timings)[math.ceil(.95 * len(timings)) - 1]:.1f}", flush=True)
        for name, observed in counts.items():
            print(f"  {name}: {observed}", flush=True)


if __name__ == "__main__":
    main()
