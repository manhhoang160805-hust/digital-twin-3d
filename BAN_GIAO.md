# 3d_realtime_space · Spatial Lab V10
Ngày bàn giao 15/11/2026. Bản nguồn a23d16bb9538ac111797bd5069a5b8a7e1ada92d. Đây là ghi chú tiếp tục dự án. Lịch sử nguyên văn cần xuất từ tài khoản cũ.

## Chạy trên Windows
Giải nén ZIP. Trong thư mục chứa dist, mở Terminal và chạy `py -m http.server 8000 --bind 127.0.0.1 --directory dist`, rồi mở http://127.0.0.1:8000/. Cho phép webcam khi trang hỏi. Trang cần Internet để lấy thư viện và trọng số. Riêng nhánh YOLO26 cục bộ dùng start_windows.bat với Python 3.11/3.12 và hướng dẫn README-EXPERIMENT.md. Mã nằm trong dist và local-server, kiểm thử trong tests, ảnh minh họa các phiên bản trong docs.

## Những quyết định đã chốt
Mục tiêu là theo dõi phòng bằng camera, dựng người và vật thể trong cùng hệ tọa độ, kết hợp cảm biến về sau. Ưu tiên Human → Things → hành động tương tác → Space. Tách theo dõi nhanh khỏi tái dựng chi tiết. GHUM 33 khớp, MoveNet dự phòng, BodyPix phân vùng. Bề dày thân và chiều sâu phòng từ webcam là ước lượng. SAM 3D Body, MapAnything và MoGe là ứng viên nghiên cứu.
V9 xử lý ca ngồi gần camera chỉ thấy mặt, vai và áo bằng vùng cơ thể nhìn thấy, đồng bộ người và nền theo khung. V10 cải thiện khung bao và ghép ID theo chuyển động, thêm chế độ chỉ phân tích người. 23 kiểm thử JavaScript đạt khi đóng gói. Chưa đo độ trễ webcam và số lần đổi ID trên laptop thật.

## Bước làm tiếp
Bật Chỉ phân tích người, Phân vùng 24 phần cơ thể và Vùng cơ thể trên ảnh. Kiểm tra hộp có phủ áo và vai ở cận cảnh. Chuyển sang chế độ nhiều người để thử hai người đi cắt nhau. Thu các clip cận mặt–vai, nửa người quay nghiêng, toàn thân đứng, ngồi nhìn từ bên, ngồi sau bàn và hai người giao nhau. Ghi số lần mất người, đổi ID, sai lệch khớp và độ trễ. Sau đó mới đánh giá tư thế ngồi, giơ tay, vẫy tay, ngồi xuống và đứng lên. Báo chưa rõ khi thiếu bằng chứng. Tiếp theo là ghế/chai/laptop, nhấc và đặt chai, cuối cùng hiệu chuẩn sàn bằng mốc đo.

## Dùng ở tài khoản khác
Tạo chat mới, đính kèm ghi chú này cùng mã nguồn hoặc các file cần sửa. Yêu cầu: “Đọc BAN_GIAO.md và mã Spatial Lab V10. Tiếp tục tối ưu phát hiện và bám người trên webcam, giữ các chức năng đang có.” Bản mã local độc lập với quyền quản trị website cũ.

## Giữ bản chat gốc
Ở tài khoản cũ, vào Settings → Data Controls → Export Data. Tải ZIP qua email về cùng thư mục trên máy. Giữ nguyên ZIP xuất. Muốn lấy riêng cuộc trò chuyện, sao chép URL cuộc chat và chạy lệnh dưới đây trong thư mục đã giải nén gói dự án (thay hai đối số bằng đường dẫn ZIP xuất và URL thật):
`py tach_chat.py "D:\Downloads\export.zip" "URL-cuoc-chat"`
Công cụ đọc trên máy, ghi cuộc trò chuyện tìm được vào chat-<ID>.json trong thư mục hiện tại. Ảnh hoặc tệp được tham chiếu có thể nằm riêng trong bản xuất. Giữ thêm ảnh/video nguồn và các bản xuất phiên JSON trên máy nếu có.
