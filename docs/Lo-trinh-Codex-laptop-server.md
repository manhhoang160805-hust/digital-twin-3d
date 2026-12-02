# Kế hoạch tối ưu Spatial Lab theo môi trường

Mục tiêu đầu tiên là một camera cố định, một phòng, 0–5 người. Thứ tự triển khai là Codex → laptop RTX 2050 → server. Mỗi giai đoạn giữ một bản đối chứng cùng cấu hình, một bộ dữ liệu cố định và tiêu chí để quyết định giữ hoặc hoàn tác thay đổi. Các ngưỡng nghiệm thu bên dưới là mục tiêu, chưa phải kết quả camera.

## A. Codex — đo từng khâu, tìm lỗi và kiểm tra hồi quy

| Bước | Việc triển khai | Đầu ra và quyết định |
|---|---|---|
| A1. Chốt mốc | Chạy `node --test tests/*.test.cjs` từ thư mục Spatial-Lab-V10. Lưu phiên bản Node, cấu hình và kết quả trước khi sửa. | Lượt 30/11 đạt 39/39 trước và sau chỉnh sửa. Một test hình học đỏ thì dừng thay đổi liên quan và tìm khung gây lỗi. |
| A2. Phân vùng nền | Đo bước trích vật từ nhãn phân vùng. Tách việc tìm thành phần liên thông khỏi việc đối sánh hộp mới và lấy mẫu độ sâu. Chỉ giữ biên và các chỉ số pixel cần lấy mẫu. | Đã triển khai trong reconstruction.js. Chạy `node tests/semantic-benchmark.cjs`. Kiểm tra bản đồ thay thế, kích thước ảnh thay đổi, độ sâu mới và kết quả detector trùng vật. |
| A3. Chi phí dựng người | Tạo bộ đầu vào pose cố định gồm đứng, ngồi, nửa thân. Đo riêng nâng khớp, đặt vào phòng, dựng mesh và cập nhật renderer với 1/3/5 người. Thử tắt lần lượt màu áo, mask và lưới chi tiết. | Bảng P50/P95 theo khâu. Chỉ tái sử dụng mesh khi khớp, mask, tham số camera và trạng thái hiển thị còn phù hợp. So đầu ra đỉnh, khớp và thứ tự sâu trước/sau. |
| A4. Đếm và ID | Phát lại chuỗi hộp giả lập với ID chuẩn. Bao gồm hai người giao cắt, người quay lưng, mất 1/3/10 khung, xuất hiện tại mép, rời phòng, hộp trả muộn sau khi đổi nguồn. | Đếm riêng người thấy được và track đang giữ. So ID theo nhãn ở từng khung, số lần đếm đôi, thời gian cấp/thu hồi ID. Chuỗi không có người phải trở về 0 sau thời hạn giữ dấu. |
| A5. Sàn và phòng | Chiếu các điểm chuẩn qua camera giả lập ở ba góc chúc. Thêm nhiễu tọa độ 1/3/5 px và đặt mốc gần đường chân trời. Kiểm tra ngoài vùng, thiếu mắt cá chân, ghế dịch chuyển, bật đèn và camera lệch góc. | Ghi sai số ngang/sâu theo hàng gần và xa, số tọa độ bị từ chối, số lần khóa lại nền. Trường hợp suy biến phải báo thiếu bằng chứng. |
| A6. Tích hợp trước khi chuyển máy | Kiểm tra cùng một phiên từ lúc chụp đến lần vẽ đầu. Thử luồng ảnh, video, đóng/mở lại nguồn, tắt/bật phân vùng và phản hồi đến sai thứ tự. Đo tách khung đầu sau đổi nền với khung dùng lại nền. | Một bộ lệnh chạy lại được, bảng lỗi còn mở, có log chỉ đến khung sai. Test bằng dữ liệu tổng hợp xác minh logic. Trường hợp cần camera/trọng số được ghi rõ để kiểm tra ở B. |

### Số đo A2 trong Codex

Node v24.22.3. Bản đồ tổng hợp 256 × 192, hai vùng đồ đạc, cùng bản đồ qua nhiều lượt cập nhật. Thay đổi số track người và xen kẽ trường hợp detector đã thấy một trong hai vật. Mỗi cấu hình bỏ 20 lượt đầu, đo 200 lượt. Đây là thời gian CPU của bước trích vật khi nền ổn định. Lượt phân vùng mới vẫn cần duyệt ảnh. Thời gian inference, webcam, mạng và GPU nằm ngoài phép đo này.

| Track | P50 trước → sau (ms) | P95 trước → sau (ms) |
|---:|---:|---:|
| 1 | 3,2252 → 0,0116 | 3,8558 → 0,0713 |
| 3 | 3,2773 → 0,0112 | 4,1480 → 0,0204 |
| 5 | 3,3314 → 0,0110 | 4,0740 → 0,0211 |

### Kết quả A3 trên Codex, ngày 30/11/2026

Chạy `node tests/people-benchmark.cjs` từ thư mục Spatial-Lab-V10. Mỗi mức tải có 90 khung làm nóng và 240 khung đo. Dữ liệu khớp tổng hợp luân phiên đứng, ngồi và mất khớp nửa thân dưới, có màu trang phục, mặt sàn cố định. Một lượt trước và một lượt sau trên cùng môi trường Node. Mỗi ô là P50 / P95, đơn vị ms/khung.

| Người | Nâng khớp sau | Đặt vào phòng sau | Dựng lưới trước | Dựng lưới sau | Tổng trước | Tổng sau |
|---:|---:|---:|---:|---:|---:|---:|
| 1 | 0,033 / 0,076 | 0,028 / 0,073 | 0,344 / 0,829 | 0,177 / 0,438 | 0,419 / 0,965 | 0,251 / 0,556 |
| 3 | 0,051 / 0,109 | 0,064 / 0,148 | 0,893 / 1,478 | 0,421 / 0,792 | 1,015 / 1,672 | 0,555 / 1,025 |
| 5 | 0,072 / 0,140 | 0,058 / 0,111 | 1,477 / 2,101 | 0,700 / 1,289 | 1,627 / 2,313 | 0,847 / 1,465 |

Bản tối ưu dùng lại sin/cos trên vòng tròn đơn vị và tính trực tiếp tọa độ từng đỉnh. SHA-256 của khớp sau đặt vào phòng, đỉnh, màu, chỉ số tam giác và nhãn bộ phận trùng trước/sau ở cả ba mức tải. Còn phải đo cập nhật renderer, tải buffer lên GPU và ảnh hưởng của mask, màu, mức chi tiết theo từng cấu hình. Giữ nguyên đầu vào khi đổi cấu hình, ghi riêng thời gian CPU gửi lệnh vẽ và thời gian GPU hoàn thành. Sai số vị trí ngoài thực địa và độ trễ camera đến màn hình được nghiệm thu ở bước B.

### A3 tiếp theo — cập nhật bộ đệm của renderer

Chạy `node --test tests/renderer-layout.test.cjs`. Đầu vào là 120 khung chuyển động ngang, mất khớp gối và bàn chân trong 5 khung của mỗi chu kỳ 20 khung. Mỗi người có pha chuyển động lệch nhau, màu trang phục cố định. Bộ đếm trong Node ghi số byte index và màu khi tạo thuộc tính hoặc đánh dấu cần cập nhật. Cột trước tính theo hành vi mã cũ là thay index và ghi màu mỗi khung.

| Người | Trước (byte/120 khung) | Sau (byte/120 khung) |
|---:|---:|---:|
| 1 | 2 424 960 | 221 472 |
| 3 | 7 274 880 | 708 336 |
| 5 | 12 124 800 | 1 195 200 |

Bài thử đối chiếu từng giá trị index và màu sau mỗi khung, thử riêng đổi liên kết tam giác có cùng số phần tử, sửa màu tại chỗ và tắt màu. Hình học dùng lại bộ đệm khi kích thước và kiểu phù hợp. Renderer cập nhật trực tiếp vị trí khi liên kết tam giác thay đổi để tránh nội suy qua hai sơ đồ kết nối khác nhau. Cần đo tiếp thời gian CPU so sánh hai mảng và GPU vẽ trong Three.js, đặc biệt với cảnh màu áo thay đổi liên tục.

## B. Laptop — nghiệm thu phần cứng và camera thật

1. **Cố định điều kiện.** Ghi GPU/driver, trình duyệt, model và độ phân giải thực của webcam. Bắt đầu ở 720p/30 nếu camera hỗ trợ, detector 640, batch 1. Chạy nguồn điện ổn định. Xác nhận backend sau khung inference đầu. Đo riêng lần tải trọng số đầu tiên.
2. **Tạo dữ liệu chuẩn.** Quay 24 clip, mỗi clip 30–45 giây, gồm 6 tình huống × 2 góc × 2 lần độc lập. Sáu tình huống là phòng trống đổi sáng, một người qua mốc sàn, hai người giao cắt, đứng/ngồi sau bàn, 4–5 người hai hàng, cận mặt rồi ra khỏi ảnh. Gán ID ẩn danh, hộp phần thấy, tư thế đủ bằng chứng và cặp trước–sau. Tách tập chỉnh và tập nghiệm thu theo buổi quay. Thêm hai clip dịch camera và di chuyển ghế.
3. **Đo hình học.** Đo kích thước hình chữ nhật sàn, dùng bốn góc và mốc tâm theo giao diện. Giữ riêng ít nhất sáu vị trí đo kiểm ở hai bên và ba khoảng cách. Cho người đứng từng vị trí. Ghi sai số theo cm, theo hàng và tỷ lệ hệ thống trả tọa độ. Ghi riêng người ngồi hoặc bị khuất chân.
4. **So cấu hình trên cùng clip 1×.** Chạy browser baseline, YOLO local, rồi biến thể tracker trên cùng detections. Sau đó mới đổi pose. So 640 với 512 và bật từng tác vụ quét vùng, mask, depth. Mỗi cấu hình warm-up 30 giây, chạy ba lần, xen kẽ thứ tự. Xuất bảng từng clip và khung lỗi xấu nhất.
5. **Điều kiện đạt đề xuất.** Đếm đúng ≥95% khung cho 0–3 người và ≥90% cho 4–5. IDF1 ≥0,85 trên video có nhãn. Với các cặp có nhãn rõ, đúng thứ tự ≥95% và trả lời ≥90%. Với chân rõ trong vùng mốc, sai số sàn P50 ≤15 cm, P95 ≤30 cm. Trễ lấy ảnh tới gửi lệnh vẽ P95 ≤150 ms cho 1–3 người và ≤250 ms cho 4–5 người. Báo trễ vật lý riêng bằng quay chuyển động thật và màn hình cùng lúc.
6. **Chốt bản laptop.** Chạy nóng 30 phút, thử ngắt/nối webcam, đổi ánh sáng và khởi động lại. Theo dõi tuổi khung, số khung bỏ, VRAM, RAM, nhịp pose, nhịp vẽ. Nếu nhóm người xa bị hụt khi hạ độ phân giải, giữ độ phân giải cũ và giảm tải tác vụ nền. Chỉ đưa bản đạt tiêu chí sang C.

## C. Server — đo lợi ích mạng và phát hành có thể quay lại

1. **Chọn phần chuyển.** Bản đầu giữ vòng camera → nhận diện → hiển thị trên laptop và gửi trạng thái phòng lên server. Nếu cần server suy luận, dựng cấu hình đối chứng gửi ảnh nén; tính thêm encode, upload, queue, inference, trả kết quả và vẽ. Không cộng timestamp từ hai máy khi chưa đồng bộ đồng hồ.
2. **Dựng staging.** Ghim code, trọng số, dependencies, cấu hình và calibration theo camera. Kiểm tra health sau nạp model thật. Chạy lại clip nghiệm thu của B, so số người, ID, tọa độ, P95 và tài nguyên với bản laptop.
3. **Tải và lỗi.** Backend hiện giới hạn một kết nối inference. Nghiệm thu một camera trước. Trước khi mở rộng, cần tách tracker theo phiên và giới hạn hàng chờ theo camera. Mô phỏng mạng chậm, mất kết nối và khởi động lại dịch vụ. Loại bỏ phản hồi thuộc phiên cũ. MQTT/ghi lịch sử chậm phải có bộ đếm bản tin bỏ và không gây dồn khung hình.
4. **Phát hành.** Thử một phòng, giữ cấu hình laptop đã đạt để quay lại. So KPI theo cảnh và số camera thực tế. Nếu server làm vượt P95, giữ xử lý ảnh ở laptop và chỉ đồng bộ telemetry. Chốt endpoint, phiên bản model và cấu hình đã nghiệm thu trước khi nhân rộng.
