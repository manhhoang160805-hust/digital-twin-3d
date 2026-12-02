# Hướng dẫn Triển khai (Deploy) Spatial Lab V22

Thư mục phát hành trình duyệt nằm hoàn toàn trong `dist/` (không cần bước build Node.js). Backend tăng tốc YOLO26 & Digital Twin telemetry nằm trong `local-server/`.

---

## 1. Deploy Web Static (100% trên trình duyệt — Cloudflare Pages / Netlify / GitHub Pages)

Bản static trong `dist/` chạy trực tiếp BlazePose GHUM, MoveNet, COCO-SSD, Depth Anything V2 và SegFormer B0 ngay trên trình duyệt của người dùng (WASM/WebGL).

- **Cloudflare Pages**:
  - Đã cấu hình sẵn [wrangler.toml](file:///c:/app_hust/project/3d_realtime_space/Spatial-Lab-V10/wrangler.toml) (`pages_build_output_dir = "dist"`) và [dist/_headers](file:///c:/app_hust/project/3d_realtime_space/Spatial-Lab-V10/dist/_headers).
  - Lệnh deploy thủ công hoặc qua plugin Cloudflare:
    ```sh
    npx wrangler pages deploy dist --project-name spatial-lab-3d
    ```
- **Netlify (Project đã tạo sẵn qua tài khoản `manhhoang160805-hust`)**:
  - **Project**: `spatial-lab-3d-v22` (`Site ID`: `e2e91394-b589-4e8f-861b-37a4540cc5ce`, đã link tại `.netlify/state.json`)
  - **Dashboard**: https://app.netlify.com/projects/spatial-lab-3d-v22
  - **URL sau khi deploy**: https://spatial-lab-3d-v22.netlify.app *(mặc định mới tạo có thể bật SSO team login — tắt trong Access controls nếu muốn mở công khai trên điện thoại)*
  - **Cách 1 — Đẩy lên GitHub để Netlify tự động build/deploy (Git CD)**:
    ```sh
    git remote add origin https://github.com/manhhoang160805-hust/spatial-lab-3d.git
    git push -u origin main
    ```
    Sau đó vào **Dashboard → Project configuration → Build & deploy → Link repository**, chọn repo trên; Netlify sẽ tự đọc [netlify.toml](file:///c:/app_hust/project/3d_realtime_space/Spatial-Lab-V10/netlify.toml) (`publish = "dist"`).
  - **Cách 2 — Xuất bản thủ công thư mục `dist/` không cần Node**:
    Mở tab **Deploys** của `spatial-lab-3d-v22` rồi kéo-thả thư mục `dist/` vào vùng upload (hoặc chạy `npx netlify deploy --prod --dir=dist` nếu đã cài Node).
- **GitHub Pages**:
  - Đã có workflow tự động [.github/workflows/deploy-pages.yml](file:///c:/app_hust/project/3d_realtime_space/Spatial-Lab-V10/.github/workflows/deploy-pages.yml).

### Kết nối Web Static với Backend GPU từ xa
Khi mở bản Web Static (ví dụ `https://spatial-lab-3d.pages.dev`) và muốn đẩy frame sang server YOLO GPU riêng (ví dụ `https://gpu.example.com`):
1. Trên backend GPU, khai báo `SPATIAL_ALLOWED_ORIGINS=https://spatial-lab-3d.pages.dev`.
2. Mở trình duyệt với tham số:
   `https://spatial-lab-3d.pages.dev/?server=https://gpu.example.com`
   (URL được lưu vào `localStorage`; truyền `?server=local` để quay lại chế độ trình duyệt thuần).

---

## 2. Chạy Local Windows / Mạng LAN (Webcam + Camera Điện thoại không dây)

- **Chế độ Preview Dual HTTP + HTTPS (không cần Python GPU)**:
  - Chạy [start_antigravity_preview.bat](file:///c:/app_hust/project/3d_realtime_space/Spatial-Lab-V10/start_antigravity_preview.bat):
    - Laptop: `http://127.0.0.1:8000/`
    - Điện thoại cùng Wi-Fi (bắt buộc HTTPS cho `getUserMedia`): `https://<LAN-IP>:8443/phone-cam.html`
- **Chế độ Python FastAPI + YOLO26 (`local-server`)**:
  - Windows: chạy [start_windows.bat](file:///c:/app_hust/project/3d_realtime_space/Spatial-Lab-V10/start_windows.bat) (mở tại `http://127.0.0.1:8765/index.html`).
  - Linux: chạy [start_linux.sh](file:///c:/app_hust/project/3d_realtime_space/Spatial-Lab-V10/start_linux.sh).

---

## 3. Deploy Backend Docker / Linux GPU CUDA / HTTPS & Telemetry

```sh
# Chạy CPU + Web UI trên port 8765
docker compose up --build -d

# Chạy kèm MQTT Broker (Mosquitto)
SPATIAL_MQTT_HOST=mosquitto docker compose --profile telemetry up --build -d

# Chạy trên máy chủ có NVIDIA GPU (NVIDIA Container Toolkit)
docker build -f Dockerfile.gpu -t spatial-lab:gpu .
docker run --gpus all -p 8765:8765 -v ./weights:/app/weights spatial-lab:gpu
```

### Biến môi trường Backend (`local-server/app.py`)
| Biến | Mặc định | Ý nghĩa |
|---|---|---|
| `SPATIAL_HOST` | `127.0.0.1` | Bind `0.0.0.0` cho Docker / LAN |
| `SPATIAL_PORT` | `8765` | Cổng HTTP/WebSocket |
| `SPATIAL_SSL_CERTFILE` / `SPATIAL_SSL_KEYFILE` | rỗng | Bật HTTPS/WSS trực tiếp trong `uvicorn` |
| `SPATIAL_ALLOW_LAN` | `1` | Cho phép `same_origin` khớp IP LAN / domain hiện tại |
| `SPATIAL_ALLOWED_ORIGINS` | rỗng | Danh sách origin frontend static được phép (phân tách bằng dấu `,`) |
| `SPATIAL_MAX_WS_CLIENTS` | `4` | Số kết nối WebSocket camera tối đa đồng thời |
| `SPATIAL_YOLO_MODEL` | `yolo26n-seg.pt` | Tên trọng số YOLO26 trong `weights/` |
| `SPATIAL_MQTT_HOST` / `SPATIAL_INFLUX_WRITE_URL` | rỗng | Xuất Digital Twin Eclipse Ditto / InfluxDB v2 |

Kiểm tra tình trạng backend, số kết nối đang hoạt động và bộ đếm telemetry tại `GET /api/health`.
