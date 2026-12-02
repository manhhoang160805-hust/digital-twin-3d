"""Single-user, loopback-only YOLO26 laboratory. Camera is owned by the browser."""
from __future__ import annotations

import asyncio
import io
import logging
import math
import os
from pathlib import Path
import secrets
import threading
import time
from urllib.parse import urlparse

from fastapi import FastAPI, HTTPException, Request, WebSocket, WebSocketDisconnect
from fastapi.responses import RedirectResponse
from fastapi.staticfiles import StaticFiles

ROOT = Path(__file__).resolve().parents[1]
MODEL_NAME = "yolo26n-seg.pt"
MAX_BYTES = 2_000_000
MAX_PIXELS = 2_000_000
MAX_SIDE = 1920
app = FastAPI(title="Spatial YOLO Lab", docs_url=None, redoc_url=None)
tokens: dict[str, float] = {}
inference_lock = asyncio.Lock()
active_socket: WebSocket | None = None
logger = logging.getLogger("spatial-lab")


def same_origin(origin: str | None, host: str | None) -> bool:
    """A local malicious web page must not get a camera/inference session."""
    if not origin or not host:
        return False
    try:
        parsed = urlparse(origin)
        return parsed.scheme in {"http", "https"} and parsed.netloc == host and parsed.hostname in {"localhost", "127.0.0.1", "::1"}
    except ValueError:
        return False


def decode_frame(raw: bytes):
    from PIL import Image, UnidentifiedImageError
    if not raw or len(raw) > MAX_BYTES:
        raise ValueError("Khung hình rỗng hoặc vượt giới hạn 2 MB")
    try:
        with Image.open(io.BytesIO(raw)) as image:
            w, h = image.size
            if w < 16 or h < 16 or w > MAX_SIDE or h > MAX_SIDE or w*h > MAX_PIXELS:
                raise ValueError("Ảnh quá lớn hoặc quá nhỏ; gửi tối đa 1920 px và 2 triệu pixel")
            image.load()
            return image.convert("RGB")
    except (UnidentifiedImageError, OSError, Image.DecompressionBombError) as exc:
        raise ValueError("Không đọc được ảnh JPEG/PNG") from exc


class YoloEngine:
    def __init__(self):
        self.model = None
        self.device = "chưa nạp"
        self._lock = threading.Lock()

    def predict(self, raw: bytes):
        # Decode/limit before downloading weights or allocating accelerator memory.
        image = decode_frame(raw)
        with self._lock:
            started = time.perf_counter()
            if self.model is None:
                import torch
                from ultralytics import YOLO
                self.device = "cuda:0" if torch.cuda.is_available() else "cpu"
                weights = ROOT / "weights" / MODEL_NAME
                weights.parent.mkdir(exist_ok=True)
                self.model = YOLO(str(weights))
            inference_started = time.perf_counter()
            result = self.model.predict(image, imgsz=640, conf=0.20, max_det=35, device=self.device, verbose=False)[0]
            detections = []
            polygons = result.masks.xy if result.masks is not None else []
            for index, box in enumerate(result.boxes):
                x1, y1, x2, y2 = map(float, box.xyxy[0].cpu().tolist())
                score = float(box.conf[0].cpu())
                if not all(math.isfinite(v) for v in (x1,y1,x2,y2,score)):
                    continue
                cls = int(box.cls[0].cpu())
                item = {"class":result.names[cls], "class_id":cls, "score":score,
                        "bbox":[x1,y1,max(0.0,x2-x1),max(0.0,y2-y1)]}
                if index < len(polygons):
                    polygon = polygons[index]
                    # Bounded transport; bbox/conf are unchanged by contour sampling.
                    stride = max(1, math.ceil(len(polygon)/160))
                    item["polygon"] = polygon[::stride].tolist()
                detections.append(item)
            return {"type":"result", "model":MODEL_NAME, "device":self.device,
                    "width":image.width, "height":image.height,
                    "inference_ms":(time.perf_counter()-inference_started)*1000,
                    "server_ms":(time.perf_counter()-started)*1000,
                    "detections":detections, "metric":False}


engine = YoloEngine()


@app.get("/api/health")
def health():
    return {"service":"spatial-yolo-lab", "protocol":1, "model":MODEL_NAME,
            "loaded":engine.model is not None, "device":engine.device,
            "body_model":"GHUM in browser; not SAM 3D Body", "metric":False}


@app.post("/api/session")
async def session(request: Request):
    # fetch() may omit Origin on same-origin POST; Sec-Fetch-Site is checked then.
    origin = request.headers.get("origin")
    host = request.headers.get("host")
    local_host = urlparse("http://" + (host or "")).hostname in {"127.0.0.1", "localhost", "::1"}
    is_same = same_origin(origin,host) if origin else request.headers.get("sec-fetch-site") == "same-origin" and local_host
    if request.headers.get("x-spatial-lab") != "1" or not is_same:
        raise HTTPException(403, "Mở giao diện từ cùng server localhost")
    now=time.monotonic()
    for key, expiry in list(tokens.items()):
        if expiry < now:
            del tokens[key]
    if len(tokens) > 50:
        raise HTTPException(429, "Có quá nhiều phiên chờ")
    token=secrets.token_urlsafe(32)
    tokens[token]=now+60
    return {"token":token}


@app.websocket("/api/live")
async def live(ws: WebSocket):
    global active_socket
    token=ws.query_params.get("token", "")
    expires=tokens.pop(token,0)
    if expires < time.monotonic() or not same_origin(ws.headers.get("origin"),ws.headers.get("host")):
        await ws.close(code=1008)
        return
    if active_socket is not None:
        await ws.close(code=1013)
        return
    active_socket=ws
    try:
        await ws.accept()
        while True:
            raw=await ws.receive_bytes()
            if len(raw)>MAX_BYTES:
                await ws.send_json({"type":"error","message":"Khung vượt giới hạn 2 MB"})
                continue
            await ws.send_json({"type":"progress","message":"YOLO đang xử lý; lần đầu có thể tải trọng số. Xem cửa sổ server nếu chờ lâu."})
            try:
                async with inference_lock:
                    result=await asyncio.to_thread(engine.predict,raw)
                await ws.send_json(result)
            except ValueError as exc:
                await ws.send_json({"type":"error","message":str(exc)})
            except Exception:
                logger.exception("YOLO inference failed")
                await ws.send_json({"type":"error","message":"YOLO chưa chạy được. Kiểm tra Internet, gói ultralytics và thông báo trong cửa sổ server."})
    except WebSocketDisconnect:
        pass
    finally:
        if active_socket is ws:
            active_socket=None


@app.get("/")
def home():
    return RedirectResponse("/experiment.html")


app.mount("/", StaticFiles(directory=ROOT/"dist",html=True),name="web")


if __name__ == "__main__":
    import uvicorn
    print("\nSpatial Lab: http://127.0.0.1:8765/experiment.html\n")
    print("YOLO tải trọng số ở lần phân tích đầu tiên. Ctrl+C để dừng.\n")
    uvicorn.run(app,host="127.0.0.1",port=8765,ws_max_size=MAX_BYTES+1024,access_log=False)
