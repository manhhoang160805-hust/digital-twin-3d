"""Eclipse Ditto / OpenTwins Protocol Envelope & InfluxDB v2 Time-Series Bridge.

Zero mandatory extra dependencies: uses standard library HTTP for InfluxDB v2 line protocol
and optional paho-mqtt if SPATIAL_MQTT_HOST is configured.
"""
from __future__ import annotations

import json
import logging
import os
import queue
import threading
import time
import urllib.request
from datetime import datetime, timezone
from typing import Any

logger = logging.getLogger("spatial-lab.bridge")


def build_ditto_envelope(
    result: dict[str, Any],
    namespace: str = "org.spatiallab",
    thing_name: str = "room-main",
) -> dict[str, Any]:
    """Map server perception delta into an Eclipse Ditto Protocol modify envelope."""
    detections = result.get("detections", [])
    people = [d for d in detections if d.get("class") == "person"]
    objects = [d for d in detections if d.get("class") != "person"]
    event_ns = _event_time_ns(result)
    seconds, nanos = divmod(event_ns, 1_000_000_000)
    utc = datetime.fromtimestamp(seconds, timezone.utc).strftime("%Y-%m-%dT%H:%M:%S")
    return {
        "topic": f"{namespace}/{thing_name}/things/twin/commands/modify",
        "headers": {"content-type": "application/json", "correlation-id": str(result.get("seq", 0))},
        "path": "/features",
        "value": {
            "perception": {
                "properties": {
                    "model": result.get("model"),
                    "device": result.get("device"),
                    "inferenceMs": round(float(result.get("inference_ms", 0.0)), 2),
                    "serverMs": round(float(result.get("server_ms", 0.0)), 2),
                    "peopleCount": len(people),
                    "objectCount": len(objects),
                    "timestamp": f"{utc}.{nanos:09d}Z",
                    "timestampSource": "server-receive" if "server_received_at_ns" in result else "publisher",
                }
            },
            "entities": {
                "properties": {
                    "people": [
                        {
                            "trackId": p.get("track_id"),
                            "score": round(float(p.get("score", 0.0)), 3),
                            "bbox": [round(float(v), 1) for v in p.get("bbox", [0, 0, 0, 0])],
                        }
                        for p in people[:12]
                    ],
                    "objects": [
                        {
                            "trackId": o.get("track_id"),
                            "class": o.get("class"),
                            "score": round(float(o.get("score", 0.0)), 3),
                            "bbox": [round(float(v), 1) for v in o.get("bbox", [0, 0, 0, 0])],
                        }
                        for o in objects[:20]
                    ],
                }
            },
        },
    }


def _event_time_ns(result: dict[str, Any]) -> int:
    stamp = result.get("server_received_at_ns", result.get("published_at_ns"))
    return int(stamp) if stamp is not None else time.time_ns()


def format_influx_line(result: dict[str, Any], room_tag: str = "room-main") -> str:
    """Format telemetry as InfluxDB v2 Line Protocol (nanosecond precision)."""
    detections = result.get("detections", [])
    people_n = sum(1 for d in detections if d.get("class") == "person")
    obj_n = len(detections) - people_n
    inf_ms = float(result.get("inference_ms", 0.0))
    srv_ms = float(result.get("server_ms", 0.0))
    ts_ns = _event_time_ns(result)
    return (
        f"spatial_twin,room={room_tag} "
        f"people_count={people_n}i,object_count={obj_n}i,"
        f"inference_ms={inf_ms:.2f},server_ms={srv_ms:.2f} {ts_ns}"
    )


class TwinExternalPublisher:
    """Non-blocking background publisher for optional MQTT (Mosquitto/Ditto) and InfluxDB v2."""

    def __init__(self) -> None:
        self.mqtt_host = os.environ.get("SPATIAL_MQTT_HOST", "").strip()
        self.mqtt_port = int(os.environ.get("SPATIAL_MQTT_PORT", "1883"))
        self.mqtt_topic = os.environ.get("SPATIAL_MQTT_TOPIC", "spatiallab/room-main/twin/delta")
        self.influx_url = os.environ.get("SPATIAL_INFLUX_WRITE_URL", "").strip()
        self.influx_token = os.environ.get("SPATIAL_INFLUX_TOKEN", "").strip()
        self.latest_ditto: dict[str, Any] = {}
        self._queue: queue.Queue[dict[str, Any]] = queue.Queue(maxsize=32)
        self._enabled = bool(self.mqtt_host or self.influx_url)
        self._mqtt_client = None
        self._stats_lock = threading.Lock()
        self.published_mqtt = 0
        self.published_influx = 0
        self.dropped_queue_full = 0
        self.mqtt_errors = 0
        self.influx_errors = 0
        if self._enabled:
            threading.Thread(target=self._worker, daemon=True).start()

    @property
    def enabled(self) -> bool:
        return self._enabled

    def metrics(self) -> dict[str, Any]:
        with self._stats_lock:
            return {
                "enabled": self._enabled,
                "queue_depth": self._queue.qsize(),
                "published_mqtt": self.published_mqtt,
                "published_influx": self.published_influx,
                "dropped_queue_full": self.dropped_queue_full,
                "mqtt_errors": self.mqtt_errors,
                "influx_errors": self.influx_errors,
                "dropped_total": self.dropped_queue_full + self.mqtt_errors + self.influx_errors,
            }

    def publish(self, result: dict[str, Any]) -> dict[str, Any]:
        if "server_received_at_ns" not in result:
            result = {**result, "published_at_ns": str(time.time_ns())}
        envelope = build_ditto_envelope(result)
        self.latest_ditto = envelope
        if self._enabled:
            try:
                self._queue.put_nowait(result)
            except queue.Full:
                with self._stats_lock:
                    self.dropped_queue_full += 1
        return envelope

    def _ensure_mqtt(self):
        if not self.mqtt_host or self._mqtt_client is not None:
            return
        try:
            import paho.mqtt.client as mqtt  # type: ignore
            client = mqtt.Client()
            client.connect_async(self.mqtt_host, self.mqtt_port, keepalive=30)
            client.loop_start()
            self._mqtt_client = client
        except Exception as exc:
            logger.warning("MQTT bridge unavailable (%s); continuing without MQTT.", exc)
            with self._stats_lock:
                self.mqtt_errors += 1
            self.mqtt_host = ""

    def _worker(self) -> None:
        self._ensure_mqtt()
        while True:
            item = self._queue.get()
            envelope = build_ditto_envelope(item)
            if self._mqtt_client is not None:
                try:
                    info = self._mqtt_client.publish(self.mqtt_topic, json.dumps(envelope), qos=0)
                    if getattr(info, "rc", 0) == 0:
                        with self._stats_lock:
                            self.published_mqtt += 1
                    else:
                        with self._stats_lock:
                            self.mqtt_errors += 1
                except Exception as exc:
                    with self._stats_lock:
                        self.mqtt_errors += 1
                    logger.debug("MQTT publish error: %s", exc)
            if self.influx_url:
                try:
                    line = format_influx_line(item).encode("utf-8")
                    req = urllib.request.Request(self.influx_url, data=line, method="POST")
                    req.add_header("Content-Type", "text/plain; charset=utf-8")
                    if self.influx_token:
                        req.add_header("Authorization", f"Token {self.influx_token}")
                    with urllib.request.urlopen(req, timeout=1.5):
                        pass
                    with self._stats_lock:
                        self.published_influx += 1
                except Exception as exc:
                    with self._stats_lock:
                        self.influx_errors += 1
                    logger.debug("InfluxDB publish error: %s", exc)
