# Spatial Lab — bản thử camera + YOLO26

## Chạy nhanh trên Windows 11

1. Cài Python 3.11 hoặc 3.12 từ https://www.python.org/downloads/ . Bật Python Launcher và thêm Python vào PATH.
2. Giải nén toàn bộ bộ thử nghiệm ra một thư mục; không chạy trực tiếp trong ZIP.
3. Nhấp đúp `start_windows.bat`. Lần đầu cần Internet để cài thư viện; có thể chờ vài phút.
4. Giữ cửa sổ server mở. Vào **http://127.0.0.1:8765/experiment.html** bằng Chrome hoặc Edge.
5. Đợi dòng **Đã thấy server YOLO26**, chọn **YOLO26 cục bộ**, bấm **Bật camera**, cho phép camera.
6. Lần phân tích đầu tiên tự tải `yolo26n-seg.pt` vào `weights/` (cần Internet).
7. Thử đứng, ngồi, ngả thân và chỉ quay nửa người. Bấm **Giữ khung** để so ảnh với mô hình.
8. **Dựng bề mặt khung này** là tác vụ sâu riêng, có thể chậm và tải thêm mô hình. Bấm Hủy nếu cần.
9. **Xuất phiên JSON** lấy tư thế, dữ liệu hình học và tối đa 300 lượt đo của phiên. File không kèm ảnh.
10. Nút **Dừng** giải phóng camera; Ctrl+C trong cửa sổ server để dừng Python.

## Ubuntu

Cài Python 3.11/3.12 và hỗ trợ venv, rồi chạy `bash start_linux.sh`. Mở cùng địa chỉ localhost ở trên. Nếu Ubuntu có Python mới hơn, tạo `.venv` bằng Python 3.11/3.12 trước. Không cần quyền root để chạy ứng dụng.

## Những gì đã được triển khai

- YOLO26-seg chạy thật trên Python, trả hộp, lớp, độ tin cậy và đường viền; không trả dữ liệu giả.
- GHUM 33 khớp trong browser dựng phần người nhìn thấy. Có khớp 2D dự phòng khi không lấy được GHUM.
- Tracking theo hình học trong browser giữ ID tạm thời; chưa phải ByteTrack, chưa nhận dạng danh tính.
- Vật thể là mô hình đại diện theo lớp. Vật lớn và người chưa có khớp dùng khung bao để tránh một khối đặc suy đoán che toàn bộ người. Không gian là bề mặt sâu tương đối theo một khung đã giữ.
- Không phủ ảnh camera lên cảnh 3D. Camera không cần thấy toàn thân; phần thiếu bị ẩn.
- Hiển thị nguồn mô hình, tuổi kết quả, độ trễ phân tích, nhịp AI và nhịp vẽ riêng.
- Một khung xử lý tại một thời điểm. Depth giữ khung và chạy riêng; có hủy.

## Hai chế độ rõ ràng

**Trình duyệt:** GHUM + COCO-SSD, không phải YOLO. Ảnh không gửi về máy chủ; trình duyệt vẫn tải thư viện/trọng số từ CDN.

**YOLO26 cục bộ:** camera do browser mở; ảnh JPEG thu nhỏ tối đa 640 px gửi tới Python trên chính máy này qua WebSocket. Python dùng GPU nếu PyTorch nhận CUDA; nếu không sẽ dùng CPU. GHUM vẫn chạy tại browser. Một server chấp nhận một kết nối suy luận.

Không kết nối trang HTTPS bên ngoài trực tiếp sang HTTP localhost. Hãy mở đúng trang do Python phục vụ để tránh mixed content, CORS và quyền mạng cục bộ.

## GPU NVIDIA (tùy chọn)

Script cài đặt mặc định không đảm bảo PyTorch có CUDA. Muốn bật GPU, dừng server và dùng bộ chọn lệnh chính thức tại https://pytorch.org/get-started/locally/ để cài PyTorch phù hợp driver vào `.venv`. Không chọn bản CUDA theo phỏng đoán.

Kiểm tra trên Windows: `.venv\Scripts\python.exe -c "import torch; print(torch.cuda.is_available())"`

Kiểm tra trên Ubuntu: `.venv/bin/python -c "import torch; print(torch.cuda.is_available())"`

## Giới hạn và cách đánh giá

Đây là bản thử tích hợp, chưa có SAM 3D Body/MHR, SAM 3D Objects, SLAM hoặc căn phòng đo theo mét. Mesh người dựng từ khớp và giả định bề rộng; không phải hình dáng đo chính xác. Phân loại tư thế bằng luật hình học có thể sai; thiếu chân sẽ báo chưa rõ. Sàn là tham chiếu; bề mặt chiều sâu chưa khôi phục vùng bị che hoặc mặt sau. Đường viền YOLO hiện dùng cho lớp ảnh bằng chứng, chưa fit bề rộng mesh người.

Đếm người hiển thị là số phát hiện trong một lượt, không phải số người duy nhất trong toàn bộ video. ID có thể đổi khi che khuất. Video hiển thị trực tiếp; hộp thuộc khung đã phân tích, nên có độ trễ được ghi trên giao diện. Khi giữ khung, ảnh và mô hình dùng cùng ảnh nguồn.

Tốc độ phụ thuộc phần cứng, model, mạng tải lần đầu và số người. Không cam kết FPS. Bộ test tự động kiểm tra giao thức server và xử lý lỗi; không thay thế phép đo chất lượng YOLO/GHUM trên webcam thật.

## Xử lý lỗi

- Không tìm thấy camera: đóng ứng dụng đang chiếm webcam; thử nút tải ảnh.
- Bị từ chối quyền: cấp lại quyền camera cho localhost trên thanh địa chỉ.
- Chưa thấy server: xác nhận đã chạy script và đang mở trang localhost, không phải trang hosted.
- Không tải model: xem cửa sổ Python, kiểm tra Internet và cài lại thư viện. Không tự chuyển sang dữ liệu giả.
- Chậm: chọn GHUM Lite; tạm bỏ depth. CPU YOLO và GHUM cùng dùng CPU có thể chậm đáng kể.
- TensorFlow/CDN không tải: bản thử vẫn cần Internet cho mô hình trong browser, kể cả khi Python chạy cục bộ.
- Đổi engine/cấu hình sẽ dừng camera và bắt đầu một phiên mới; không ghép ID của hai phiên.

## Nguồn

- https://github.com/ultralytics/ultralytics
- https://docs.ultralytics.com/models/yolo26/
- https://github.com/tensorflow/tfjs-models/tree/master/pose-detection
- https://github.com/tensorflow/tfjs-models/tree/master/coco-ssd
- https://github.com/DepthAnything/Depth-Anything-V2

Giấy phép của thư viện và trọng số phụ thuộc từng dự án; xem nguồn trước khi phân phối hoặc triển khai thương mại.

## Bản sửa V9 cho trang chính `/`

- Cận cảnh thiếu hông: khi BodyPix tách được vùng áo nối với mặt, dựng khối theo phần cơ thể thực sự nhìn thấy. Không yêu cầu đủ vai–hông và không thêm chân ngoài ảnh. Nếu nhiều người bị nhập cùng vùng, bỏ cách dựng này.
- Bề dày chỉ là giả định có giới hạn; đường viền 2D không chứng minh hình dáng 3D chính xác. Chế độ toàn thân vẫn dùng lưới theo khớp.
- Cảnh 3D trực tiếp dùng một ảnh giữ chung cho khớp, vật, phân vùng và depth; chờ các kết quả rồi cập nhật cùng lúc. Dừng cập nhật giữ khung cuối; Tiếp tục camera bỏ lớp depth cũ.
- Giới hạn dải chiều sâu hiển thị và sửa tham chiếu khoảng cách khi chỉ thấy mặt. Đây không phải đo phòng theo mét hoặc SLAM.
- Nhãn 3D giữ kích thước gần cố định theo màn hình.
- Đã chạy mô hình browser trên hai ảnh cận cảnh (thẳng và nghiêng), kiểm tra lưới và bộ test hình học. Chưa kiểm chứng luồng camera thật trên máy người dùng hoặc WebGL trên GPU của máy đó.

Các thay đổi đồng bộ cảnh và mask cận cảnh nằm ở trang chính; trang `/experiment.html` vẫn là luồng thử YOLO cục bộ riêng.
