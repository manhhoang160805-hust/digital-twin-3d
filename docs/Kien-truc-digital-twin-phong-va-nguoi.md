# Bản sao số phòng và người theo thời gian thực

Thiết kế đề xuất ngày 03/12/2026 cho Spatial Lab. Bản nghiệm thu đầu dùng một camera RGB cố định, một phòng, 0–5 người và một điện thoại để xem. Phạm vi của bản này gồm hình học kiến trúc đơn giản theo mét, một số đồ nội thất đã đo và hình người cập nhật theo quan sát. Lịch và ngưỡng dưới đây là mục tiêu kỹ thuật. Kết quả trên phòng thật cần đo riêng.

## Phòng thể tích từ video phòng máy · bản ngày 08/12/2026

Mở [phòng máy trên máy chủ cục bộ](http://127.0.0.1:8765/index.html?sample=clip-2). Ứng dụng khởi động ở **Phối cảnh**. Kéo để xoay quanh phòng, dùng **Từ trên** để xem lối đi giữa các dãy, hoặc **Góc camera** để đối chiếu với video. Chọn một màn hình trong danh sách để đọc tâm, kích thước, độ sâu và bàn đỡ. **Đo từ vật này** đo khoảng cách giữa hai tâm. JSON chứa hệ tọa độ, các bộ phận và quan hệ người–ghế–bàn. PLY chứa các mặt tam giác và hỗ trợ xuất riêng vật đang chọn.

1. **Dựng phòng trước.** Với clip 2, tệp `dist/samples/clip-2-layout.json` lưu hai điểm tụ, góc trần, mép 18 màn hình và các mốc cửa, quạt, đồng hồ được đánh dấu trên ảnh 640 × 360. Hai hướng phòng được giả định vuông góc. Các tia đi qua mép vật được giao với mặt phẳng của từng dãy để dựng bàn, màn hình và ghế trong cùng hệ tọa độ. Màn hình có vỏ trước, vỏ sau và đế tiếp xúc mặt bàn. Phòng có 4 dãy, 10 bàn, 18 trạm máy và 18 vị trí ghế theo mô hình. Một phần ghế và hai vách ngoài góc quay được suy ra để khép kín căn phòng.
2. **Đặt người sau.** YOLO cung cấp vùng người theo từng khung. Vị trí đầu lấy từ khớp hoặc phần trên của đường viền. Thuật toán ghép đồng thời các vị trí người với các ghế dựa trên sai lệch khi chiếu ngược lên ảnh và chiều cao thân có thể ngồi. Khi người đứng, hệ thống dùng giao điểm chân–sàn nếu thấy cổ chân, hoặc tìm vị trí trên sàn trống phù hợp với bề rộng và chiều cao biểu kiến. Khi thiếu căn cứ để xác định điểm tựa, người đó được ghi vào danh sách chưa định vị. Các chi bị bàn che vẫn là tư thế ước lượng.
3. **Đổi phòng.** Khi mở nguồn khác, ứng dụng dùng độ sâu trung vị trong vùng nhận diện, các mặt phẳng ước lượng của phòng và các vật quan sát được ở nguồn mới. Lượt kiểm thử đổi trực tiếp từ clip 2 sang clip 3 xác nhận sơ đồ trạm máy riêng của clip 2 được gỡ khỏi cảnh. Các vật của clip 3 chưa được đo đạc thực địa.

| Kiểm tra trên clip 2 | Kết quả | Ý nghĩa |
| --- | --- | --- |
| Chiếu lại 34 đầu mút của 17 màn hình có đủ hai mép | RMS 0,69 px ở 640 × 360 | Khớp phối cảnh tại các mốc đã dùng để dựng. Màn hình bị cắt ở mép ảnh được loại khỏi phép kiểm tra. |
| Thứ tự gần–xa tại tâm 17 màn hình so với Depth Anything V2 | 126/136 cặp cùng thứ tự, 10 cặp lệch | So sánh hai cách ước lượng trên cùng một ảnh. Cả hai đều có thể sai. |
| Đếm người tại 14 thời điểm từ 00:00 đến 25:00 | 45 lượt người nhìn thấy qua 14 khung. Số người khớp kiểm đếm bằng mắt ở cả 14 khung. | Các mốc tính theo giây là 0, 1, 3, 6, 10, 15, 20, 30, 45, 120, 122, 360, 900 và 1500. Một người xuất hiện nhiều lần được tính một lượt trong mỗi khung. |
| Vị trí và điểm tựa | Ba người ngồi tại cùng ba trạm qua cả 14 khung. Ở 02:00 và 02:02 có thêm một người đứng ở lối đi. Ở 25:00 có thêm một người lộ đầu và vai ngay trước ống kính, được ghi nhận là chưa định vị. | Đối chiếu trạng thái trên các khung đã xem. Cả 14 khung cùng một phòng, một số mốc đã dùng để sửa thuật toán. |
| Cập nhật khi phát liên tục | Nhận 4 kết quả mới ở giây 10,223, 10,592, 10,959 và 11,337 trên đồng hồ video. | Khoảng 0,37 giây giữa hai quan sát trong đoạn thử ngắn trên máy này. Nhịp xử lý dài hạn chưa được đo bằng phép thử này. |

Khi độ sáng hoặc số người tiền cảnh thay đổi mạnh, ứng dụng kiểm tra các mốc nền trước khi quyết định dựng phòng khác. Ở 14 khung trên, có từ 25 đến 37 mốc ảnh hỗ trợ căn chỉnh. Với khung cần căn chỉnh nhưng không khớp được, vùng người được giữ ở trạng thái chưa định vị. Màu áo lấy từ phần đường viền riêng của từng người và loại các pixel ở biên hoặc thuộc nhiều người. Các trạm có vị trí người hoặc tựa ghế nhìn thấy có cùng hướng cho mặt ghế, chân ghế và hình người.

Tỷ lệ hiện dùng chiều cao camera 1,65 m, mặt bàn 0,74 m và trần 3,80 m giả định. Độ chính xác theo mét, chiều sâu các dãy và hình dạng phía sau camera cần số đo thật hoặc góc quay thứ hai để xác minh. Hướng nhìn, động tác tay và màu trang phục khi bị che có thể khác video. Tệp JSON đánh dấu tỷ lệ bằng `metric: false` và lưu nguồn ước lượng của từng vật.

Phép dựng phối cảnh dựa trên nguyên lý đường tụ và mặt phẳng tham chiếu. Mô hình độ sâu đơn mắt cho thêm một phép đối chiếu thứ tự gần–xa. Với nhiều vị trí camera, các điểm chung giữa hai ảnh cho phép kiểm tra độ sâu bằng thị sai. [Single View Metrology, Oxford](https://robots.ox.ac.uk/~vgg/publications/2000/Criminisi00a/) · [Depth Anything V2](https://depth-anything-v2.github.io/) · [MIT News về tái dựng đa góc nhìn](https://news.mit.edu/2022/seeing-whole-from-some-parts-0617)

Để kiểm tra lại toàn bộ chuỗi bằng trình duyệt có Playwright và máy chủ YOLO đang chạy, chạy `node tests/volume-playback.cjs http://127.0.0.1:8765`. Đối số tùy chọn tiếp theo là thư mục hiện có để ghi ảnh các góc nhìn, kết quả ở 14 thời điểm, mô hình PLY và JSON tại giây 122.

## Chế độ đối chiếu bằng bề mặt ảnh và độ sâu

Mở `/index.html?sample=clip-2` trên máy chủ Spatial Lab. **Góc camera** là góc đối chiếu với video. Tắt **Hiện người và vùng thay đổi** để kiểm tra riêng nền gồm cửa sổ, đồng hồ, dãy máy và mặt bàn. **Phối cảnh** cho thấy các bề mặt ở những độ sâu khác nhau và những khoảng trống phía sau vật che. Chọn một vùng trong danh sách và bật **Chỉ xem vùng đối tượng chọn** để xem hoặc xuất riêng vùng đó.

Với clip dài khoảng 30 phút, quy trình lấy 64 khung trải đều theo thời gian, căn được 60 khung về góc đầu bằng điểm đặc trưng, luồng quang học và RANSAC. Sau khi loại vùng người bằng mặt nạ YOLO, màu nền tại mỗi pixel được lấy bằng trung vị của ít nhất ba quan sát. Có 94,59% diện tích ảnh thỏa điều kiện này. 13 vùng neo xuất hiện trong ít nhất nửa số khung đã căn. Một thiết bị có thể có nhiều vùng neo, ví dụ mặt màn hình và chân đế.

Depth Anything V2 Small tạo độ sâu tương đối cho nền. Trên video đang phát, ứng dụng khớp các điểm của nền với khung mới, tách phần thay đổi và chiếu các pixel nhìn thấy vào cùng hệ tọa độ. Số người hiển thị trong danh sách đến từ bộ nhận diện. Một học sinh bị màn hình che vẫn có thể xuất hiện trong ảnh kết xuất khi bộ đếm bỏ sót em đó. [Depth Anything V2](https://github.com/DepthAnything/Depth-Anything-V2) · [Khái niệm tách nền của OpenCV](https://docs.opencv.org/4.x/d1/dc5/tutorial_background_subtraction.html)

| Kiểm tra trên ảnh 640 × 360 | Đồng hồ | Khung cửa | Màn hình |
| --- | ---: | ---: | ---: |
| Độ lệch vị trí ảnh ở 10 s | 1 px | 0 px | 1 px |
| Độ lệch vị trí ảnh ở 122 s | 0 px | 0 px | 1 px |

Kết quả trên dùng đối sánh mẫu ảnh 32 × 32 pixel trong phạm vi ±12 pixel quanh mỗi mốc. Khoảng cách bàn ghế theo mét, vị trí chân học sinh và hình dạng mặt khuất vẫn cần số đo hoặc thêm góc quay cùng phòng.

### Dựng lại các tệp của clip

Chạy hai lệnh dưới đây từ thư mục dự án khi máy chủ đang phục vụ chính bản mã này. Lệnh Python dùng OpenCV và trọng số YOLO phân vùng. Lệnh Node dùng Playwright, Edge trên Windows và mô hình chiều sâu của ứng dụng. Có thể đặt biến môi trường `PLAYWRIGHT_CHANNEL` để chọn trình duyệt đã cài.

```sh
python local-server/prepare_room_plate.py dist/samples/clip-2.mp4 dist/samples/clip-2-room.png
node local-server/prepare_room_depth.cjs http://127.0.0.1:8765
```

Lệnh đầu ghi nền RGBA và danh sách vùng neo. Lệnh sau kiểm tra ảnh mà máy chủ thực sự trả về, tính độ sâu và ghi dấu SHA-256 của nền vào danh sách. Nếu vừa dựng lại nền mà chưa lưu độ sâu, trình duyệt tính độ sâu khi mở clip. Với nguồn camera mới, ứng dụng quét lại nền tại nguồn trước khi hiển thị người.

## 1. Người dùng sẽ thấy gì?

Điện thoại mở phòng ở góc của camera. Người dùng có thể xoay sang góc nhìn từ trên để biết người nào đang ở hàng bàn nào. Khi camera thấy một người đi vòng sau bàn, ID di chuyển liên tục, mặt bàn che phần chân trong góc nhìn tương ứng. Khi mất quan sát, giao diện cho biết lần cuối thấy người ở đâu và cách hiện tại bao lâu. Xoay mô hình sang phía sau ghế chỉ đổi góc quan sát của người xem. Nó không cung cấp thêm bằng chứng về người đang khuất.

Phòng có thể tạo từ số đo tay hoặc một lượt quét riêng. Mỗi tường, cửa, bàn, ghế có ID, kích thước, gốc đặt và nguồn dữ liệu. Dùng mô hình 3D đơn giản đúng kích thước trước; thay bằng tài sản chi tiết về sau mà vẫn giữ ID và phép biến đổi. Tách chất lượng hình ảnh, độ đúng của kích thước và độ mới của trạng thái thành ba phép nghiệm thu riêng.

## 2. Nguồn dữ liệu và quyền cập nhật

| Thành phần | Dữ liệu chuẩn | Được thay đổi khi nào | Xử lý khi thiếu bằng chứng |
|---|---|---|---|
| Vỏ phòng | Sàn, tường, cửa đo bằng mét; lưới GLB tùy chọn | Nạp phiên bản phòng được kiểm tra | Giữ bản gần nhất, nêu ngày đo và vùng chưa khảo sát |
| Camera | Nội tại, hệ số méo, vùng cắt ảnh, ngoại tại trong phòng | Hiệu chuẩn mới hoặc định vị lại đạt kiểm tra | Ngừng phát tọa độ mét mới, tiếp tục theo dõi trong ảnh |
| Đồ cố định | Kích thước và vị trí đo; mặt đỡ có biên | Cập nhật sau khảo sát | Giữ mô hình đã biết với thời điểm xác minh |
| Ghế, đồ di động | ID, lớp, vị trí, bằng chứng nhiều khung | Xác nhận vật đã dịch chuyển, camera vẫn định vị đúng | Báo lần cuối thấy; hủy liên kết ghế/người khi bằng chứng mất |
| Người | ID cục bộ theo phiên, điểm neo trong phòng, bộ khớp tương đối, thời gian | Theo từng kết quả quan sát hợp lệ | Giữ ngắn hạn có nhãn dự đoán, sau đó chuyển mất dấu. Đếm riêng người quan sát được |

Mã hiện tại đã có `floor-map.js`, worker người/vật, `renderer.js`, `twin-store.js`, backend FastAPI và cầu MQTT tùy chọn. Trong `app.js`, `standingPosition` cấp `floorPositionM` cho mặt bằng và xuất JSON. `reconstruction.js` và `renderer.js` chưa trực tiếp đọc trường này. Việc đầu tiên là thống nhất nguồn tọa độ cho avatar, mặt bằng và bản tin điện thoại.

## 3. Đo căn phòng và đặt camera vào cùng hệ tọa độ

1. Chọn một góc sàn làm gốc. Quy ước X dọc tường chính, Y hướng lên, Z hoàn thành hệ tay phải. Ghi rõ chiều tăng của tọa độ sâu trên mặt bằng khi chuyển sang hệ này. Đo chiều dài, rộng, cao phòng, các góc bàn, cao mặt bàn và cao mặt ghế. Lưu đơn vị mét.
2. Hiệu chuẩn nội tại bằng bảng chuẩn chụp ở nhiều vị trí và góc nghiêng, phủ cả biên ảnh. Khóa hoặc ghi rõ độ phân giải, zoom, cắt ảnh, chế độ chống rung. Khi resize hoặc letterbox để chạy detector, ánh xạ điểm về đúng pixel nguồn trước khi định vị.
3. Đặt nhiều AprilTag tại vị trí đã đo, ưu tiên mốc trải rộng và có mốc trên mặt đứng. Dùng các góc tag 3D–2D, OpenCV PnP với loại ngoại lai và tinh chỉnh. Kiểm tra điểm trước camera, hướng camera, sai số chiếu lại và sai số trên ít nhất sáu mốc giữ riêng ở gần, xa và hai mép. Ngoại tại OpenCV biến điểm phòng sang camera; kiểm tra phép nghịch đảo và quy ước trục khi đưa vào Three.js.
4. Với chân tiếp đất, khử méo rồi giao tia với mặt sàn. Ưu tiên điểm gót/mũi giày thấy rõ khi mô hình có, kiểm tra độ lệch nếu dùng mắt cá làm đại diện. Chân đứng trên bục cần mặt đỡ tương ứng. Gần đường chân trời, sai số một vài pixel có thể tạo sai số lớn theo chiều sâu. Nhiễu thử ±1/3/5 pixel để ước lượng độ nhạy theo vùng và từ chối vị trí thiếu ổn định.
5. Phép chuyển chung phải áp dụng cùng lúc cho gốc cơ thể, khớp và lưới. Vẽ lại mốc và chân người lên **ảnh nguồn** để phát hiện lỗi lật trục, sai tâm, sai zoom. Lưu `roomVersion`, `calibrationId`, cấu hình camera và ngày đo.
6. Khi nền nghi dịch chuyển, theo dõi tag hoặc mốc tĩnh để phân biệt camera xoay với ghế bị kéo. Nếu định vị lại thành công, chỉ cập nhật camera. Nếu thất bại, giữ phiên bản phòng và chuyển sang trạng thái mất định vị. Trước khi phục hồi, loại các kết quả đang bay thuộc hiệu chuẩn cũ.

Với camera cầm tay đi khảo sát, lựa chọn đầu là dùng số đo hoặc bản vẽ để dựng khối. Nếu có RGB-D, thử ghép các khung sâu đã đăng ký bằng TSDF trong Open3D, tách người khỏi nền và kiểm tra lại kích thước. Nếu chỉ có RGB di động, thử SLAM đa góc nhìn như ORB-SLAM3 với mốc kích thước thật, kiểm tra sai số khi quay về điểm đầu. Bản đồ điểm dùng để định vị vẫn cần bước dựng mặt tường/sàn và xác minh kích thước trước khi thành mô hình kiến trúc. Chỉ mở nhánh này khi thực sự cần cho phép người vận hành di chuyển camera.

## 4. Định vị người và đồ vật

| Tình huống | Thuật toán và quyết định triển khai | Tình huống có thể làm sai |
|---|---|---|
| Người xuất hiện hoặc giao cắt | Giữ detector YOLO hiện có; lưu hộp, điểm tin cậy và timestamp. So tracker hiện tại với ByteTrack trên cùng detections. Chỉ một nơi cấp ID trong mỗi phiên. Chạy phát hiện toàn ảnh định kỳ kể cả khi đang bám ROI | Chồng hình hoàn toàn, người rất nhỏ, người mới đi vào rìa |
| Diễn hoạt cơ thể | Giữ GHUM/MoveNet làm đối chứng. Chạy pose trên ROI người, ưu tiên người đang thay đổi động tác; thử MediaPipe 33 khớp. Neo bộ xương tương đối vào tọa độ phòng đã xác nhận. Khóa chiều dài xương theo track, đo độ rung và độ trễ khi giơ tay | World landmarks có gốc ở cơ thể; cần thêm ngoại tại và vị trí gốc để đặt vào phòng |
| Ngồi hoặc bị che | Chấm riêng bằng chứng hông–gối, hình chiếu ghế, mặt ghế và diễn biến đứng xuống/ngồi lên. Nếu chỉ thấy đầu/vai, tiếp tục đếm người và hiển thị phần thấy được. Chỉ gắn neo ghế khi đủ bằng chứng | Người đứng sau bàn có khung bao rất giống người ngồi |
| Bình nước trên bàn | Chiếu mặt bàn đã đo ra ảnh. Kiểm tra vùng đáy bình, vật che, lịch sử tiếp xúc và thứ tự sâu. Có thể dùng nhiều mặt đỡ ứng viên; nếu còn mơ hồ, để quan hệ chưa rõ. Khi nhấc lên, giải phóng neo | Từ một góc, bình đứng sau bàn cũng có thể chồng ảnh mặt bàn |
| Đồ đạc dịch chuyển | Dò thay đổi theo vùng trong phòng đã định vị, xác nhận qua nhiều quan sát. Chỉ cập nhật tư thế vật có thay đổi | Người đi ngang che ghế hoặc bật đèn làm ảnh thay đổi |

Phép thử quan trọng là kéo một chiếc ghế khi camera cố định và sau đó xoay camera khi ghế đứng yên. Hai hành động phải tạo **hai loại sự kiện khác nhau**. Nếu một camera không đáp ứng cảnh nhiều người che nhau ở hàng xa, thử camera thứ hai với ngoại tại chung, đồng bộ thời gian, ghép người theo vị trí và ràng buộc chiếu lại trước khi tam giác hóa. Đánh giá cải thiện trên cùng clip đồng bộ trước khi tăng phần cứng.

## 5. Từ camera đến màn hình điện thoại

Laptop cạnh camera giữ mô hình phòng, lấy ảnh, chạy suy luận và cập nhật trạng thái. Điện thoại tải GLB một lần theo phiên bản và vẽ bằng Three.js. Kết nối WebSocket nhận snapshot ban đầu, sau đó nhận thay đổi người, vật và camera. Sau khi mất kết nối, nếu thiếu chuỗi bản tin hoặc đổi phiên bản phòng, xin snapshot mới. MQTT có thể cấp dữ liệu cho lịch sử, cảm biến và dashboard nhà máy. Chu kỳ ghi dữ liệu độc lập với vòng vẽ.

Mỗi bản tin có `roomId`, `roomVersion`, `cameraId`, `calibrationId`, `sessionId`, `frameId`, `seq`, `captureTime`, miền đồng hồ, thời điểm cập nhật, ID thực thể, tọa độ mét hoặc null, nguồn quan sát và trạng thái observed/predicted/lost. Khớp còn có hệ trục và độ tin cậy riêng. ID người là ID tạm trong phiên. Dùng cảnh mẫu hoặc người đồng ý tham gia khi lưu clip để đánh giá. Với vận hành thường ngày, gửi trạng thái hình học và giới hạn quyền xem theo phòng.

| Khâu | Cấu hình khởi đầu để đo | Khi quá tải |
|---|---|---|
| Thu ảnh | 720p/30 nếu thiết bị hỗ trợ; mỗi worker giữ một khung đang xử lý và tối đa một khung mới nhất chờ | Bỏ khung cũ đang chờ; đo cả tỷ lệ bỏ và khoảng cách giữa các quan sát |
| Detector và pose | So input 512/640, batch 1; mục tiêu ban đầu 10–15 lần cập nhật người/giây | Giảm lịch mask hoặc depth trước, kiểm tra recall người xa khi giảm độ phân giải |
| Tác vụ phòng | Hiệu chuẩn khi khởi động hoặc mất định vị; kiểm tra mốc nền theo nhịp riêng | Chia tác vụ nặng hoặc tạm hoãn trong lúc đông người |
| Điện thoại | Mục tiêu 30 FPS hiển thị; nội suy ngắn theo timestamp, đo cả thời gian đệm do nội suy | Khi trễ, lấy trạng thái mới nhất đủ phiên bản. Hiện tuổi kết quả; giới hạn thời gian tiếp tục dự đoán |

Ngân sách ban đầu cho P95 150 ms trong LAN với 1–3 người: 30 ms nhận khung/chờ, 65 ms detector và pose trên đường xử lý quyết định, 15 ms đặt người/đóng gói, 20 ms truyền và 20 ms hiển thị. Đây là phân bổ để tìm nút thắt. Tính P95 đầu cuối từ các mẫu đầu cuối ghép đúng frame; các P95 thành phần không cộng được thành P95 toàn hệ thống. Dùng đồng hồ đơn điệu trên từng máy. Để đo trễ vật lý, quay cùng một khung hình cả động tác thật và màn hình điện thoại; lặp nhiều lần. So sánh cả thời gian từ khi người bước vào tới lần đầu xuất hiện.

## 6. Thứ tự triển khai và điều kiện chuyển giai đoạn

Ước lượng 15–22 ngày làm việc cho một người, tùy dữ liệu và quyền truy cập phần cứng. Mỗi mốc có sản phẩm dùng để kiểm tra.

| Mốc | Công việc và đầu ra | Phép thử để chốt |
|---|---|---|
| A1 · Codex · 1–2 ngày | Nạp đúng ba video videoplayback, videoplayback (1), videoplayback (2). Lập manifest theo tệp/checksum, codec, kích thước, FPS, thời lượng. Chạy mở, phát, seek, lặp, đổi nguồn qua cùng đường UI; báo lỗi giải mã riêng với lỗi nạp mô hình | Xác nhận khung đầu, giữa, cuối, timestamp và lần render kết quả đầu cho từng clip. Đổi clip không nhận lại track cũ. Tệp không có mốc đo chỉ dùng đánh giá thị giác, ID và lỗi phát |
| A2 · Codex · 2–3 ngày | Viết hợp đồng scene và module đổi hệ trục. Một phòng thử có bàn, ghế, sáu mốc và người đi qua hai hàng. Tích hợp floor-map → neo avatar → renderer → bản tin | JSON, mặt bằng và chân avatar khớp cùng tọa độ. Kiểm thử có camera lệch, crop, aspect ratio đổi, mất mốc và kết quả pose về muộn |
| A3 · Codex · 2–3 ngày | Làm công cụ phát lại timestamp và xuất bảng theo frame. Gán nhãn người/ID/tư thế/che khuất/tiếp xúc ở đoạn chọn; hai người rà lại đoạn mơ hồ nếu có thể. So tracker trên cùng detections, sau đó mới thay pose | Báo số đếm, ID switch, độ phủ, sai tư thế ngồi và danh sách khung sai. Tách clip phát triển và clip giữ riêng nghiệm thu trước khi chỉnh ngưỡng |
| B1 · Laptop · 2–3 ngày | Đo phòng, mốc, bàn và ghế. Hiệu chuẩn ở cấu hình camera sẽ dùng. Nạp mô hình phòng, chạy với một người đứng trên mốc gần/xa, sau đó đi/ngồi | Đạt cổng tọa độ và đúng hàng trước khi thêm người. Với các mốc xa kém, sửa bố trí mốc hoặc góc camera rồi đo lại |
| B2 · Laptop + điện thoại LAN · 3–4 ngày | Bật tracker, pose, vẽ trên điện thoại. Thu 24 clip: 6 tình huống × 2 góc đã hiệu chuẩn × 2 buổi độc lập. Tình huống gồm phòng trống đổi sáng, đi qua mốc, hai người giao cắt, đứng/ngồi sau bàn, 4–5 người hai hàng, cận cảnh rời ảnh. Thêm ca nhấc bình, kéo ghế và xê dịch camera | So ba lượt cho mỗi cấu hình trên cùng nội dung; công bố P50/P95, kết quả riêng người xa và các khung lỗi. Chạy nóng 30 phút, đo VRAM/RAM và mất khung |
| C1 · Server thử nghiệm · 3–4 ngày | Ubuntu/Docker phục vụ mô hình phòng, phân quyền và đồng bộ snapshot/delta. Giữ đường xử lý laptop làm đối chứng. Chỉ thử suy luận server nếu có nút thắt GPU đã đo | Cùng clip, cùng phiên bản model; đo thêm encode, upload, queue, download và điện thoại vẽ. Mất mạng rồi nối lại phải về đúng trạng thái hiện tại |
| C2 · Một phòng thí điểm · 2–3 ngày | Chạy một camera trước, tách tracker theo phiên nếu mở thêm camera. Ghim cấu hình/trọng số, có cách quay lại bản laptop | Đạt bảng dưới theo từng nhóm cảnh, ghi rõ ngoại lệ. Nếu nguồn khác hoặc nhiều camera chưa đạt, chỉ phát hành cấu hình đã đo |

## 7. Bảng nghiệm thu đề xuất

| Đại lượng | Cách đo và ngưỡng để xem xét phát hành |
|---|---|
| Phòng và đồ cố định | Ít nhất sáu kích thước độc lập gồm rộng/dài phòng, cao mặt bàn, vị trí hai hàng bàn. Mục tiêu sai số tuyệt đối ≤5 cm với cảnh dựng tay. Kiểm tra thêm chồng mô hình lên ảnh ở hai góc |
| Vị trí người | Trên chân rõ trong vùng hiệu chuẩn: khoảng cách ngang sàn so mốc thật, P50 ≤15 cm, P95 ≤30 cm, tỷ lệ trả được tọa độ ≥90%. Báo riêng hàng xa và trường hợp khuất chân |
| Số người và ID | Đếm đúng ≥95% khung với 0–3 người, ≥90% với 4–5. IDF1 ≥0,85 theo clip gán nhãn; ghi thêm số lần đổi ID, mất rồi cấp lại ID và thời gian một người ảo tồn tại sau khi rời ảnh |
| Tư thế và mặt đỡ | Ma trận nhầm lẫn đứng/ngồi/chưa rõ. Với cặp trước–sau có nhãn rõ: đúng ≥95%, độ phủ ≥90%. Với bình đặt/nhấc, đo tỷ lệ gán đúng bàn và thời gian bỏ neo; ca mơ hồ phải ghi cả số lần từ chối |
| Độ trễ và ổn định | Mục tiêu trễ vật lý P95 ≤150 ms cho 1–3 người, ≤250 ms cho 4–5 trong LAN. Báo nhịp pose, nhịp render, tuổi quan sát, P95 và số lần đứng hình >500 ms. Đo sau khởi động và sau 30 phút |
| Mất định vị | Báo thời gian phát hiện, thời gian tìm lại mốc, báo động sai khi đổi sáng. Khi đã tuyên bố mất định vị, số bản tin xuất tọa độ mét mới từ hiệu chuẩn cũ phải bằng 0 |

Nếu hệ thống bỏ người, kiểm tra detector trước tracker. Nếu đếm đúng nhưng gán nhầm hàng, kiểm tra phép biến đổi và điểm neo. Nếu người đứng yên mà sàn đúng, cổ tay vẫn rung thì mới chỉnh pose hoặc bộ lọc khớp. Nếu đồng hồ render nhanh mà điện thoại thể hiện động tác cũ, truy một frame từ lúc chụp qua hàng chờ đến lần đầu được vẽ.

## 8. Tài liệu và mã đối chiếu

- OpenCV, nội tại/ngoại tại và quy ước solvePnP. [Tài liệu](https://docs.opencv.org/4.x/d5/d1f/calib3d_solvePnP.html)
- AprilRobotics, kích thước tag, tham số camera và bài toán pose. [AprilTag 3](https://github.com/AprilRobotics/apriltag)
- Zhang và cộng sự, ghép detection điểm thấp vào các track đang có. [Bài báo ByteTrack, ECCV 2022](https://www.ecva.net/papers/eccv_2022/papers_ECCV/papers/136820001.pdf) · [Mã nguồn](https://github.com/FoundationVision/ByteTrack)
- Google, định nghĩa tọa độ ảnh và tọa độ tương đối của bộ khớp. [Pose Landmarker](https://developers.google.com/edge/mediapipe/solutions/vision/pose_landmarker)
- Tích hợp ảnh RGB-D theo pose và phương án SLAM cho camera di động. [Open3D](https://www.open3d.org/docs/release/tutorial/pipelines/rgbd_integration.html) · [ORB-SLAM3](https://github.com/UZ-SLAMLab/ORB_SLAM3)
- Khronos, định dạng tài sản 3D; Eclipse Ditto, quản lý trạng thái twin; GStreamer, hàng chờ có giới hạn. [glTF](https://github.com/KhronosGroup/glTF) · [Ditto](https://eclipse.dev/ditto/intro-overview.html) · [GStreamer queue](https://gstreamer.freedesktop.org/documentation/coreelements/queue.html) · [Mã GStreamer trên GitLab](https://gitlab.freedesktop.org/gstreamer/gstreamer)
- Công cụ tính chỉ số bám nhiều đối tượng từ danh sách detections, track và nhãn thật. [TrackEval](https://github.com/JonathonLuiten/TrackEval)
