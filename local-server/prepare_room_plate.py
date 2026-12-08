"""Build an observed background for a fixed video camera. Uses the project's YOLO segmentation weights."""
import argparse
import hashlib
import json
import warnings
from pathlib import Path

import cv2
import numpy as np
from ultralytics import YOLO


def record_furniture(groups, name, box, score, used):
    x, y, right, bottom = box
    best, best_iou = None, 0.55
    for i, group in enumerate(groups):
        if i in used or group["class"] != name:
            continue
        a, b, c, d = np.median(group["boxes"], axis=0)
        overlap = max(0, min(c, right) - max(a, x)) * max(0, min(d, bottom) - max(b, y))
        iou = overlap / max(1, (c-a)*(d-b) + (right-x)*(bottom-y) - overlap)
        if iou > best_iou:
            best, best_iou = i, iou
    if best is None:
        best = len(groups)
        groups.append({"class": name, "boxes": [], "scores": []})
    used.add(best)
    groups[best]["boxes"].append(box)
    groups[best]["scores"].append(score)


def prepare(video, weights, output, samples):
    cap = cv2.VideoCapture(video)
    ok, reference = cap.read()
    if not ok:
        raise ValueError("Cannot read reference frame")
    model = YOLO(weights)
    h, w = reference.shape[:2]
    gray = cv2.cvtColor(reference, cv2.COLOR_BGR2GRAY)
    corners = cv2.goodFeaturesToTrack(gray, 700, 0.012, 7)
    frames, furniture = [], []
    for index in np.linspace(0, cap.get(cv2.CAP_PROP_FRAME_COUNT) - 2, samples).astype(int):
        cap.set(cv2.CAP_PROP_POS_FRAMES, int(index))
        ok, frame = cap.read()
        if not ok:
            continue
        points, valid, _ = cv2.calcOpticalFlowPyrLK(gray, cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY), corners, None)
        valid = valid.ravel().astype(bool)
        if valid.sum() < 30:
            continue
        matrix, inliers = cv2.estimateAffinePartial2D(points[valid], corners[valid], ransacReprojThreshold=1.5)
        if matrix is None or inliers.sum() < 30 or inliers.mean() < 0.45:
            continue
        detection = model.predict(frame, conf=0.15, verbose=False)[0]
        valid_pixels = np.full((h, w), 255, np.uint8)
        used = set()
        for i, box in enumerate(detection.boxes):
            name = detection.names[int(box.cls.item())]
            if detection.masks is None:
                continue
            polygon = detection.masks.xy[i]
            if len(polygon) < 3:
                continue
            if name == "person":
                cv2.fillPoly(valid_pixels, [polygon.round().astype(np.int32)], 0)
            elif name in {"tv", "chair", "dining table", "laptop", "clock"}:
                xy = cv2.transform(polygon[None], matrix)[0]
                bounds = np.r_[xy.min(axis=0), xy.max(axis=0)]
                if name in {"tv", "laptop"}:
                    name = "computer"
                    # The same display can receive both labels in one exposure.
                    duplicate = False
                    for j in used:
                        if furniture[j]["class"] != name:
                            continue
                        other = furniture[j]["boxes"][-1]
                        wh = np.maximum(0, np.minimum(bounds[2:],other[2:])-np.maximum(bounds[:2],other[:2]))
                        overlap = wh.prod()
                        union = np.prod(bounds[2:]-bounds[:2])+np.prod(other[2:]-other[:2])-overlap
                        if overlap > 0.7 * union:
                            duplicate = True
                            break
                    if duplicate:
                        continue
                record_furniture(furniture, name, bounds, box.conf.item(), used)
        valid_pixels = cv2.erode(valid_pixels, np.ones((7, 7), np.uint8))
        aligned = cv2.warpAffine(frame, matrix, (w, h)).astype(np.float32)
        aligned[cv2.warpAffine(valid_pixels, matrix, (w, h)) < 255] = np.nan
        frames.append(aligned)
    cap.release()
    if len(frames) < 3:
        raise ValueError("Too few registered frames for a fixed background")
    pixels = np.stack(frames)
    coverage = np.isfinite(pixels[:, :, :, 0]).sum(axis=0) >= 3
    with warnings.catch_warnings():
        warnings.simplefilter("ignore", RuntimeWarning)
        color = np.nan_to_num(np.nanmedian(pixels, axis=0)).astype(np.uint8)
    if not cv2.imwrite(output, np.dstack((color, coverage.astype(np.uint8) * 255))):
        raise OSError(output)
    anchors = []
    for group in furniture:
        if len(group["boxes"]) < len(frames) * 0.5:
            continue
        x, y, right, bottom = np.median(group["boxes"], axis=0)
        anchors.append({"class": group["class"], "bbox": [round(float(v), 2) for v in (x,y,right-x,bottom-y)],
                        "hits": len(group["boxes"]), "score": round(float(np.median(group["scores"])), 3)})
    manifest = {"width": w, "height": h, "registered": len(frames), "samples": samples,
                "plateSha256": hashlib.sha256(Path(output).read_bytes()).hexdigest(),
                "coverage": round(float(coverage.mean()), 5), "anchors": anchors}
    Path(output).with_suffix(".json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    print(f"{len(frames)}/{samples} registered frames, {coverage.mean():.2%} observed background")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("video")
    parser.add_argument("output")
    parser.add_argument("--weights", default="weights/yolo26n-seg.pt")
    parser.add_argument("--samples", type=int, default=64)
    args = parser.parse_args()
    prepare(args.video, args.weights, args.output, args.samples)
