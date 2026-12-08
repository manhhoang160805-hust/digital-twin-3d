"""Replay labelled Motion JPEG streams made from the bundled room examples."""
import io
import json
from pathlib import Path
import subprocess
import tempfile
from PIL import Image, ImageEnhance, ImageDraw

ROOT = Path(__file__).resolve().parents[1]
W, H = 192, 144
cases = {"light": (0, 0), "occluder": (0, 0), "pan_left": (-8, 0),
         "pan_right": (8, 0), "tilt": (0, 8), "small_pan": (4, 0),
         "diagonal": (6, 5), "small_tilt": (0, -4), "single_bump": (4, 0)}

def make_stream(im, case, shift, dest):
    with dest.open("wb") as stream:
        for f in range(6):
            dx, dy = shift if f >= 2 else (0, 0)
            if case == "single_bump" and f != 2:
                dx, dy = 0, 0
            frame = im.transform(im.size, Image.Transform.AFFINE, (1,0,-dx,0,1,-dy))
            if case == "light" and f >= 2:
                frame = ImageEnhance.Brightness(frame).enhance(1.24)
            if case == "occluder":
                x = f*18
                ImageDraw.Draw(frame).rectangle((x,30,x+30,110), fill="orange")
            frame.save(stream, "JPEG", quality=82)

def decode_stream(path):
    data = path.read_bytes()
    end = 0
    while end < len(data):
        # Each frame here is a baseline JPEG written by Pillow without metadata.
        end_next = data.index(b"\xff\xd9", end)+2
        yield Image.open(io.BytesIO(data[end:end_next])).convert("RGBA").tobytes()
        end = end_next

with tempfile.TemporaryDirectory() as temp:
    work = Path(temp)
    manifest = []
    for photo in sorted((ROOT/"dist/samples").glob("*.jpg")):
        im = Image.open(photo).convert("RGB").resize((W,H), Image.Resampling.LANCZOS)
        for case, shift in cases.items():
            video = work/(photo.stem+"-"+case+".mjpg")
            make_stream(im, case, shift, video)
            raw = video.with_suffix(".rgba")
            raw.write_bytes(b"".join(decode_stream(video)))
            manifest.append([raw.name,case])
    (work/"clips.json").write_text(json.dumps(manifest))
    subprocess.run(["node",str(ROOT/"tests/room-drift-replay.cjs"),str(work)],check=True)
