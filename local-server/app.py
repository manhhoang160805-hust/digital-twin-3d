"""Unified Real-Time 3D Digital Twin & YOLO26 Perception Backend (FastAPI + WebSocket + Ditto/MQTT Bridge)."""
from __future__ import annotations

import asyncio
import io
import logging
import math
import os
from pathlib import Path
import secrets
import socket
import threading
import time
from urllib.parse import urlparse

from fastapi import FastAPI, HTTPException, Request, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import RedirectResponse, Response
from fastapi.staticfiles import StaticFiles

try:
    from .twin_bridge import TwinExternalPublisher
except ImportError:
    from twin_bridge import TwinExternalPublisher

ROOT = Path(__file__).resolve().parents[1]
MODEL_NAME = os.environ.get("SPATIAL_YOLO_MODEL", "yolo26n-seg.pt")
IMG_SIZE = int(os.environ.get("SPATIAL_YOLO_IMGSZ", "640"))
USE_FP16 = os.environ.get("SPATIAL_YOLO_FP16", "1") != "0"
MAX_WS_CLIENTS = max(1, int(os.environ.get("SPATIAL_MAX_WS_CLIENTS", "4")))
ALLOW_LAN_SAME_HOST = os.environ.get("SPATIAL_ALLOW_LAN", "1") != "0"
TRUST_PROXY = os.environ.get("SPATIAL_TRUST_PROXY", "1") != "0"
ALLOWED_ORIGINS = [
    o.strip().rstrip("/")
    for o in os.environ.get("SPATIAL_ALLOWED_ORIGINS", "").split(",")
    if o.strip()
]
MAX_BYTES = 2_000_000
MAX_PIXELS = 2_000_000
MAX_SIDE = 1920

app = FastAPI(title="Spatial Digital Twin Lab V22", docs_url=None, redoc_url=None)
if ALLOWED_ORIGINS:
    app.add_middleware(
        CORSMiddleware,
        allow_origins=ALLOWED_ORIGINS,
        allow_credentials=False,
        allow_methods=["GET", "POST", "OPTIONS"],
        allow_headers=["X-Spatial-Lab", "Content-Type"],
    )

tokens: dict[str, float] = {}
cam_rooms: dict[str, dict] = {}
inference_lock = asyncio.Lock()
active_socket: WebSocket | None = None
active_sockets: set[WebSocket] = set()
metrics = {
    "frames_received": 0,
    "frames_processed": 0,
    "frames_rejected": 0,
    "ws_connections": 0,
    "last_inference_ms": 0.0,
}
publisher = TwinExternalPublisher()
logger = logging.getLogger("spatial-lab")


def _primary_lan_ip() -> str:
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
            s.connect(("8.8.8.8", 80))
            return s.getsockname()[0]
    except Exception:
        return "127.0.0.1"


def _sanitize_room(room: str) -> str:
    clean = "".join(ch for ch in (room or "default") if ch.isalnum() or ch in "-_")
    return clean[:32] or "default"


def same_origin(origin: str | None, host: str | None, forwarded_host: str | None = None) -> bool:
    """Validate browser Origin against the serving host/proxy or explicit SPATIAL_ALLOWED_ORIGINS."""
    if not origin or not host:
        return False
    norm_origin = origin.strip().rstrip("/")
    if ALLOWED_ORIGINS and norm_origin in ALLOWED_ORIGINS:
        return True
    try:
        parsed = urlparse(norm_origin)
        if parsed.scheme not in {"http", "https"}:
            return False
        candidate_hosts = {host}
        if TRUST_PROXY and forwarded_host:
            candidate_hosts.add(forwarded_host.split(",")[0].strip())
        if parsed.netloc not in candidate_hosts:
            return False
        if parsed.hostname in {"localhost", "127.0.0.1", "::1"}:
            return True
        return ALLOW_LAN_SAME_HOST
    except ValueError:
        return False


def decode_frame(raw: bytes):
    from PIL import Image, UnidentifiedImageError
    if not raw or len(raw) > MAX_BYTES:
        raise ValueError("Khung hình rỗng hoặc vượt giới hạn 2 MB")
    try:
        with Image.open(io.BytesIO(raw)) as image:
            w, h = image.size
            if w < 16 or h < 16 or w > MAX_SIDE or h > MAX_SIDE or w * h > MAX_PIXELS:
                raise ValueError("Ảnh quá lớn hoặc quá nhỏ; gửi tối đa 1920 px và 2 triệu pixel")
            image.load()
            return image.convert("RGB")
    except (UnidentifiedImageError, OSError, Image.DecompressionBombError) as exc:
        raise ValueError("Không đọc được ảnh JPEG/PNG") from exc


class YoloTwinEngine:
    def __init__(self):
        self.model = None
        self.device = "chưa nạp"
        self.gpu_name = None
        self.half = False
        self.seq = 0
        self._lock = threading.Lock()

    def _ensure_loaded(self):
        if self.model is not None:
            return
        import torch
        from ultralytics import YOLO
        if torch.cuda.is_available():
            self.device = "cuda:0"
            self.gpu_name = torch.cuda.get_device_name(0)
            self.half = USE_FP16
        else:
            self.device = "cpu"
            self.half = False
        weights = ROOT / "weights" / MODEL_NAME
        weights.parent.mkdir(exist_ok=True)
        self.model = YOLO(str(weights))

    def reset_tracking(self):
        """A new camera connection starts a new sequence, even with cached weights."""
        with self._lock:
            predictor = getattr(self.model, "predictor", None)
            for tracker in getattr(predictor, "trackers", ()):
                tracker.reset()

    def predict(self, raw: bytes, track: bool = False):
        image = decode_frame(raw)
        with self._lock:
            started = time.perf_counter()
            self._ensure_loaded()
            inference_started = time.perf_counter()
            self.seq += 1
            common_kwargs = dict(
                imgsz=IMG_SIZE,
                conf=0.18,
                iou=0.45,
                max_det=45,
                device=self.device,
                half=self.half,
                verbose=False,
            )
            if track:
                try:
                    result = self.model.track(image, persist=True, **common_kwargs)[0]
                except Exception:
                    result = self.model.predict(image, **common_kwargs)[0]
            else:
                result = self.model.predict(image, **common_kwargs)[0]

            detections = []
            polygons = result.masks.xy if result.masks is not None else []
            for index, box in enumerate(result.boxes):
                x1, y1, x2, y2 = map(float, box.xyxy[0].cpu().tolist())
                score = float(box.conf[0].cpu())
                if not all(math.isfinite(v) for v in (x1, y1, x2, y2, score)):
                    continue
                cls = int(box.cls[0].cpu())
                track_id = int(box.id[0].cpu()) if getattr(box, "id", None) is not None else None
                item = {
                    "class": result.names[cls],
                    "class_id": cls,
                    "score": score,
                    "bbox": [x1, y1, max(0.0, x2 - x1), max(0.0, y2 - y1)],
                }
                if track_id is not None:
                    item["track_id"] = track_id
                if index < len(polygons) and len(polygons[index]) >= 3:
                    polygon = polygons[index]
                    stride = max(1, math.ceil(len(polygon) / 140))
                    pts = polygon[::stride].tolist()
                    item["polygon"] = pts
                    pxs = [p[0] for p in pts]
                    pys = [p[1] for p in pts]
                    item["mask_bbox"] = [min(pxs), min(pys), max(1.0, max(pxs) - min(pxs)), max(1.0, max(pys) - min(pys))]
                detections.append(item)

            payload = {
                "type": "twin_delta" if track else "result",
                "seq": self.seq,
                "model": MODEL_NAME,
                "device": f"{self.device} ({self.gpu_name})" if self.gpu_name else self.device,
                "width": image.width,
                "height": image.height,
                "inference_ms": (time.perf_counter() - inference_started) * 1000,
                "server_ms": (time.perf_counter() - started) * 1000,
                "detections": detections,
                "metric": False,
            }
            return payload


engine = YoloTwinEngine()


@app.get("/api/health")
def health():
    return {
        "service": "spatial-yolo-lab",
        "version": "22",
        "protocol": 2,
        "twin_protocol": 1,
        "model": MODEL_NAME,
        "loaded": engine.model is not None,
        "device": engine.device,
        "gpu": engine.gpu_name,
        "fp16": engine.half,
        "active_ws_clients": len(active_sockets),
        "max_ws_clients": MAX_WS_CLIENTS,
        "external_bridge": publisher.enabled,
        "metrics": {**metrics, "telemetry": publisher.metrics()},
        "body_model": "GHUM 33 multi-angle + 1-Euro Filter + 60Hz Twin Interpolator",
        "room_model": "Dual-Loop Background RANSAC Room Twin + Occlusion Inpainting",
        "metric": False,
    }


@app.get("/api/twin/ditto")
def ditto_state():
    """Return latest Eclipse Ditto / OpenTwins protocol envelope for external Digital Twin consumers."""
    return publisher.latest_ditto or {
        "topic": "org.spatiallab/room-main/things/twin/commands/modify",
        "path": "/features",
        "value": {},
    }


@app.get("/api/lan-info")
def lan_info(request: Request):
    port = int(os.environ.get("SPATIAL_PORT", "8765"))
    https_port = int(os.environ.get("SPATIAL_HTTPS_PORT", str(port)))
    return {
        "hostIp": _primary_lan_ip(),
        "httpPort": port,
        "httpsPort": https_port,
        "httpsEnabled": request.url.scheme == "https" or os.environ.get("SPATIAL_SSL_CERTFILE", "") != "",
        "phoneBridge": True,
    }


@app.post("/api/cam/push")
async def cam_push(
    request: Request,
    room: str = "default",
    w: int = 640,
    h: int = 480,
    facing: str = "environment",
    hd: str = "0",
):
    raw = await request.body()
    if not raw or len(raw) > MAX_BYTES:
        raise HTTPException(400, "Khung rỗng hoặc vượt 2 MB")
    key = _sanitize_room(room)
    now_ms = int(time.time() * 1000)
    slot = cam_rooms.setdefault(
        key,
        {"frame": None, "seq": 0, "ts": 0, "viewer_ms": 0, "sender_ms": 0, "w": 640, "h": 480, "facing": "environment", "hd": False},
    )
    slot["frame"] = raw
    slot["seq"] += 1
    slot["ts"] = now_ms
    slot["sender_ms"] = now_ms
    slot["w"] = w
    slot["h"] = h
    slot["facing"] = facing
    slot["hd"] = hd == "1"
    return {"ok": True, "seq": slot["seq"], "pcConnected": (now_ms - slot["viewer_ms"]) < 3500}


@app.get("/api/cam/latest")
async def cam_latest(room: str = "default", after: int = 0):
    key = _sanitize_room(room)
    slot = cam_rooms.setdefault(
        key,
        {"frame": None, "seq": 0, "ts": 0, "viewer_ms": 0, "sender_ms": 0, "w": 640, "h": 480, "facing": "environment", "hd": False},
    )
    deadline = time.monotonic() + 0.19
    while True:
        slot["viewer_ms"] = int(time.time() * 1000)
        if slot["frame"] is not None and slot["seq"] > after:
            return Response(
                content=slot["frame"],
                media_type="image/jpeg",
                headers={
                    "Cache-Control": "no-store",
                    "X-Cam-Seq": str(slot["seq"]),
                    "X-Cam-Ts": str(slot["ts"]),
                    "X-Cam-Width": str(slot["w"]),
                    "X-Cam-Height": str(slot["h"]),
                    "X-Cam-Facing": str(slot["facing"]),
                    "X-Cam-Hd": "1" if slot["hd"] else "0",
                },
            )
        if time.monotonic() >= deadline:
            return Response(status_code=204)
        await asyncio.sleep(0.01)


@app.get("/api/cam/status")
def cam_status(room: str = "default"):
    key = _sanitize_room(room)
    slot = cam_rooms.get(key)
    now_ms = int(time.time() * 1000)
    if not slot:
        return {"senderConnected": False, "viewerConnected": False, "seq": 0, "width": 0, "height": 0}
    return {
        "senderConnected": slot["frame"] is not None and (now_ms - slot["sender_ms"]) < 3500,
        "viewerConnected": (now_ms - slot["viewer_ms"]) < 3500,
        "seq": slot["seq"],
        "width": slot["w"],
        "height": slot["h"],
    }


_last_track_ws_id: int | None = None


@app.post("/api/session")
async def session(request: Request):
    origin = request.headers.get("origin")
    host = request.headers.get("host")
    fwd_host = request.headers.get("x-forwarded-host")
    hostname = urlparse("http://" + (host or "")).hostname
    allowed_host = hostname in {"127.0.0.1", "localhost", "::1"} or ALLOW_LAN_SAME_HOST
    is_same = (
        same_origin(origin, host, fwd_host)
        if origin
        else request.headers.get("sec-fetch-site") == "same-origin" and allowed_host
    )
    if request.headers.get("x-spatial-lab") != "1" or not is_same:
        raise HTTPException(403, "Mở giao diện từ cùng server localhost hoặc origin được phép")
    now = time.monotonic()
    for key, expiry in list(tokens.items()):
        if expiry < now:
            del tokens[key]
    if len(tokens) > 50:
        raise HTTPException(429, "Có quá nhiều phiên chờ")
    token = secrets.token_urlsafe(32)
    tokens[token] = now + 60
    return {"token": token}


async def _handle_ws_stream(ws: WebSocket, use_tracking: bool):
    global active_socket, _last_track_ws_id
    if active_socket is None and active_sockets:
        active_sockets.clear()
    token = ws.query_params.get("token", "")
    expires = tokens.pop(token, 0)
    origin = ws.headers.get("origin")
    host = ws.headers.get("host")
    fwd_host = ws.headers.get("x-forwarded-host")
    if expires < time.monotonic() or not same_origin(origin, host, fwd_host):
        await ws.close(code=1008)
        return
    if len(active_sockets) >= MAX_WS_CLIENTS:
        await ws.close(code=1013)
        return
    active_sockets.add(ws)
    active_socket = ws
    metrics["ws_connections"] += 1
    ws_id = id(ws)
    try:
        await ws.accept()
        if use_tracking:
            await asyncio.to_thread(engine.reset_tracking)
            _last_track_ws_id = ws_id
        while True:
            raw = await ws.receive_bytes()
            received_ns = time.time_ns()
            metrics["frames_received"] += 1
            if len(raw) > MAX_BYTES:
                metrics["frames_rejected"] += 1
                await ws.send_json({"type": "error", "message": "Khung vượt giới hạn 2 MB"})
                continue
            if not use_tracking:
                await ws.send_json({"type": "progress", "message": "YOLO đang xử lý khung hình…"})
            try:
                async with inference_lock:
                    if use_tracking and _last_track_ws_id != ws_id:
                        await asyncio.to_thread(engine.reset_tracking)
                        _last_track_ws_id = ws_id
                    result = await asyncio.to_thread(engine.predict, raw, use_tracking)
                    # A decimal string preserves nanoseconds in JavaScript clients.
                    result["server_received_at_ns"] = str(received_ns)
                    publisher.publish(result)
                metrics["frames_processed"] += 1
                if isinstance(result, dict) and "inference_ms" in result:
                    metrics["last_inference_ms"] = round(float(result["inference_ms"]), 2)
                await ws.send_json(result)
            except ValueError as exc:
                metrics["frames_rejected"] += 1
                await ws.send_json({"type": "error", "message": str(exc)})
            except Exception:
                metrics["frames_rejected"] += 1
                logger.exception("YOLO inference failed")
                await ws.send_json({"type": "error", "message": "YOLO chưa chạy được. Kiểm tra Internet, gói ultralytics và thông báo trong cửa sổ server."})
    except WebSocketDisconnect:
        pass
    finally:
        active_sockets.discard(ws)
        if active_socket is ws:
            active_socket = next(iter(active_sockets), None)


@app.websocket("/api/live")
async def live(ws: WebSocket):
    await _handle_ws_stream(ws, use_tracking=False)


@app.websocket("/api/twin/live")
async def twin_live(ws: WebSocket):
    await _handle_ws_stream(ws, use_tracking=True)


@app.get("/")
def home():
    return RedirectResponse("/index.html")


app.mount("/", StaticFiles(directory=ROOT / "dist", html=True), name="web")


if __name__ == "__main__":
    import uvicorn
    host = os.environ.get("SPATIAL_HOST", "127.0.0.1")
    port = int(os.environ.get("SPATIAL_PORT", "8765"))
    ssl_cert = os.environ.get("SPATIAL_SSL_CERTFILE", "").strip() or None
    ssl_key = os.environ.get("SPATIAL_SSL_KEYFILE", "").strip() or None
    scheme = "https" if (ssl_cert and ssl_key) else "http"
    shown_host = "127.0.0.1" if host == "0.0.0.0" else host
    print(f"\nSpatial Lab V22 (3D Digital Twin Studio): {scheme}://{shown_host}:{port}/index.html")
    print(f"Spatial Lab V22 (YOLO26 Experiment Lab):  {scheme}://{shown_host}:{port}/experiment.html\n")
    uvicorn_kwargs = dict(host=host, port=port, ws_max_size=MAX_BYTES + 1024, access_log=False, proxy_headers=True)
    if ssl_cert and ssl_key:
        uvicorn_kwargs["ssl_certfile"] = ssl_cert
        uvicorn_kwargs["ssl_keyfile"] = ssl_key
    uvicorn.run(app, **uvicorn_kwargs)
