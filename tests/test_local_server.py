"""Protocol tests use an injected fake predictor; they do not benchmark YOLO."""
import importlib
import io
from pathlib import Path
import unittest
import sys

from fastapi.testclient import TestClient
from PIL import Image
from starlette.websockets import WebSocketDisconnect

ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/"local-server"))
try:
    server=importlib.import_module("app")
finally:
    sys.path.pop(0)
HEADERS={"origin":"http://localhost:8765","X-Spatial-Lab":"1"}


class Predictor:
    model=object()
    device="test-only"
    gpu_name=None
    half=False
    def reset_tracking(self):
        self.reset_count=getattr(self,"reset_count",0)+1

    def predict(self,raw,track=False):
        image=server.decode_frame(raw)
        return {"type":"result","model":"injected-test-predictor","width":image.width,
                "height":image.height,"detections":[],"metric":False}


class ServerProtocolTests(unittest.TestCase):
    def setUp(self):
        self.original=server.engine
        server.engine=Predictor()
        server.tokens.clear()
        server.active_socket=None
        self.client=TestClient(server.app,base_url="http://localhost:8765")

    def tearDown(self):
        self.client.close()
        server.engine=self.original

    def token(self):
        r=self.client.post("/api/session",headers=HEADERS)
        self.assertEqual(r.status_code,200)
        return r.json()["token"]

    def image(self,size=(64,48)):
        output=io.BytesIO();Image.new("RGB",size).save(output,format="JPEG")
        return output.getvalue()

    def test_health_and_static_entry(self):
        self.assertEqual(self.client.get("/api/health").json()["service"],"spatial-yolo-lab")
        self.assertIn('id="viewport"',self.client.get("/").text)

    def test_new_twin_stream_resets_tracking(self):
        for _ in range(2):
            with self.client.websocket_connect("ws://localhost:8765/api/twin/live?token="+self.token(),headers=HEADERS) as ws:
                ws.send_bytes(self.image())
                self.assertEqual(ws.receive_json()["model"],"injected-test-predictor")
        self.assertEqual(server.engine.reset_count,2)

    def test_received_frame_keeps_one_timestamp_across_telemetry_outputs(self):
        from twin_bridge import build_ditto_envelope, format_influx_line
        with self.client.websocket_connect("ws://localhost:8765/api/twin/live?token="+self.token(),headers=HEADERS) as ws:
            ws.send_bytes(self.image())
            result=ws.receive_json()
        ns=int(result["server_received_at_ns"])
        self.assertGreater(ns,0)
        emitted=self.client.get("/api/twin/ditto").json()
        self.assertEqual(emitted,build_ditto_envelope(result))
        properties=emitted["value"]["perception"]["properties"]
        self.assertEqual(properties["timestampSource"],"server-receive")
        self.assertTrue(properties["timestamp"].endswith(f".{ns % 1_000_000_000:09d}Z"))
        self.assertEqual(format_influx_line(result).split()[-1],str(ns))

    def test_cross_origin_cannot_create_session(self):
        r=self.client.post("/api/session",headers={"Origin":"https://other.example","X-Spatial-Lab":"1"})
        self.assertEqual(r.status_code,403)
        self.assertEqual(self.client.post("/api/session").status_code,403)

    def test_cross_origin_socket_is_rejected(self):
        with self.assertRaises(WebSocketDisconnect):
            with self.client.websocket_connect("ws://localhost:8765/api/live?token="+self.token(),headers={"origin":"https://other.example"}):
                pass

    def test_frame_protocol_errors_recover_without_fabrication(self):
        with self.client.websocket_connect("ws://localhost:8765/api/live?token="+self.token(),headers={"origin":"http://localhost:8765"}) as ws:
            ws.send_bytes(b"not-an-image")
            self.assertEqual(ws.receive_json()["type"],"progress")
            self.assertEqual(ws.receive_json()["type"],"error")
            ws.send_bytes(self.image())
            self.assertEqual(ws.receive_json()["type"],"progress")
            result=ws.receive_json()
            self.assertEqual(result["model"],"injected-test-predictor")
            self.assertEqual((result["width"],result["height"]),(64,48))
            self.assertEqual(result["detections"],[])

    def test_token_is_single_use_and_disconnect_releases_slot(self):
        token=self.token()
        with self.client.websocket_connect("ws://localhost:8765/api/live?token="+token,headers={"origin":"http://localhost:8765"}):
            with self.assertRaises(WebSocketDisconnect):
                with self.client.websocket_connect("ws://localhost:8765/api/live?token="+token,headers={"origin":"http://localhost:8765"}):
                    pass
        with self.client.websocket_connect("ws://localhost:8765/api/live?token="+self.token(),headers={"origin":"http://localhost:8765"}):
            pass

    def test_size_limits_before_model_execution(self):
        with self.assertRaises(ValueError):server.decode_frame(b"x"*(server.MAX_BYTES+1))
        with self.assertRaises(ValueError):server.decode_frame(self.image((2000,20)))

    def test_v22_health_metrics_lan_origin_and_multi_ws(self):
        self.assertTrue(server.same_origin("https://192.168.1.183:8443", "192.168.1.183:8443"))
        self.assertTrue(server.same_origin("https://twin.example.com", "127.0.0.1:8765", forwarded_host="twin.example.com"))
        self.assertFalse(server.same_origin("https://evil.example", "192.168.1.183:8443"))

        t1, t2 = self.token(), self.token()
        with self.client.websocket_connect("ws://localhost:8765/api/twin/live?token=" + t1, headers={"origin": "http://localhost:8765"}) as ws1:
            with self.client.websocket_connect("ws://localhost:8765/api/twin/live?token=" + t2, headers={"origin": "http://localhost:8765"}) as ws2:
                ws1.send_bytes(self.image())
                self.assertEqual(ws1.receive_json()["model"], "injected-test-predictor")
                ws2.send_bytes(self.image())
                self.assertEqual(ws2.receive_json()["model"], "injected-test-predictor")
        # Connecting a second twin client resets ByteTrack before running inference on ws2
        self.assertGreaterEqual(server.engine.reset_count, 3)

        health = self.client.get("/api/health").json()
        self.assertEqual(health["version"], "22")
        self.assertIn("metrics", health)
        self.assertIn("telemetry", health["metrics"])
        self.assertGreaterEqual(health["metrics"]["frames_processed"], 2)


if __name__=="__main__":unittest.main()
