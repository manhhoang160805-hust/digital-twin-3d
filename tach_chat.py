"""Extract a single conversation from a ChatGPT data export on this computer."""
import json
import re
import sys
import zipfile
from pathlib import Path

if len(sys.argv) != 3:
    sys.exit("Cách dùng: py tach_chat.py export.zip URL-cuoc-chat")
match = re.search(r"(?:^|/)([0-9a-fA-F-]{36})(?:[/?#]|$)", sys.argv[2])
if not match:
    sys.exit("Hãy sao chép URL của cuộc trò chuyện đang mở.")
target = match.group(1).lower()
with zipfile.ZipFile(sys.argv[1]) as archive:
    for member in archive.namelist():
        if not re.fullmatch(r"conversations(?:[-_]\d+)?\.json", Path(member).name):
            continue
        with archive.open(member) as stream:
            records = json.load(stream)
        for record in records:
            if isinstance(record, dict) and target in (record.get("conversation_id"), record.get("id")):
                path = Path("chat-" + target + ".json")
                path.write_text(json.dumps(record, ensure_ascii=False, indent=2), encoding="utf-8")
                print(path.resolve())
                sys.exit(0)
sys.exit("Không tìm thấy ID trong bản xuất. Kiểm tra tài khoản và URL.")
