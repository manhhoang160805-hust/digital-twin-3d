# Spatial Lab · bản phát triển trên máy

Phòng máy mở ở chế độ mô hình thể tích 3D. Phòng và nội thất có hình học riêng, người được cập nhật theo video. Xem [cách xoay, đo và kết quả đối chiếu ngày 08/12/2026](docs/Kien-truc-digital-twin-phong-va-nguoi.md) để phân biệt các mốc đã khớp trên ảnh với kích thước còn ước lượng.

[Mở bản sao số với video phòng máy](http://127.0.0.1:8765/index.html?sample=clip-2) khi server cục bộ đang chạy. [Kết quả kiểm thử và hướng dẫn hiệu chuẩn sàn ngày 07/12/2026](docs/Ke-hoach-danh-gia-va-trien-khai.md) có cấu hình đã dùng, số đo trên ba clip và lệnh khởi động lại.

## Spatial Lab v4 — camera, người và cảnh ngữ nghĩa

Bản này bổ sung SegFormer B0 ADE20K để phân vùng ngữ nghĩa tường, sàn, trần, đồ đạc và môi trường từ một khung hình được giữ. Các vùng được tô màu lên bề mặt 3D tương ứng; chú giải thể hiện loại và tỷ lệ pixel, không đếm vật. Nhãn có thể sai, chưa nhận dạng vật liệu gạch và không phải phân đoạn từng cá thể. `semantic-worker.js` tải trọng số trên thiết bị và chạy WASM trong worker. JSON v4 có thêm bản đồ nhãn, PLY vẫn xuất màu ảnh gốc.

Nút **Cảnh 3D trực tiếp** chạy Depth Anything V2 ở một worker riêng và cập nhật theo chu kỳ hoàn thành + 1,5 giây, không xếp hàng frame. Người và vật tiếp tục chạy riêng; có độ trễ, không đồng bộ hoàn toàn. Bấm Dừng để ngừng worker, hoặc giữ khung hình rồi phân vùng. Chế độ này không phải SLAM hoặc tái dựng phòng 360°. Không dùng độ sâu tương đối như phép đo mét.

Kiểm tra: ảnh mẫu nhà từ bộ ví dụ Transformers.js đã thực sự chạy depth và SegFormer B0 trong browser, nhận các vùng nhà, trời, tường, cây và cỏ; bật/tắt màu và chú giải. Một luồng camera mô phỏng từ ảnh đã được chạy liên tục qua giao diện, xác nhận ít nhất hai lần cập nhật depth và nút dừng, sau đó giữ hình và phân vùng. Chưa thử webcam hay GPU của người dùng, chưa đánh giá định lượng độ chính xác hoặc hiệu năng trên các tư thế, các phòng và camera thực. Chế độ pose 3D vẫn có một người chính, có 2D dự phòng; số người và nhãn tư thế có thể sai.

Nguồn: https://huggingface.co/Xenova/segformer-b0-finetuned-ade-512-512 ; https://github.com/DepthAnything/Depth-Anything-V2 ; https://github.com/tensorflow/tfjs-models/tree/master/pose-detection/src/blazepose_tfjs .

---

# Spatial Lab v3 — người, vật và bề mặt cảnh

Ứng dụng tĩnh tiếng Việt. Chạy `sites-preview start .` tại repository; đầu ra triển khai là `dist/`. Không cần backend hoặc npm build. Camera cần HTTPS/localhost và quyền người dùng. Thư viện, WASM và trọng số được tải từ CDN; ảnh không gửi lên máy chủ.

## Luồng sử dụng

1. Chọn **Tư thế 3D · một người chính**, bật camera hoặc tải ảnh.
2. Khớp người và vật cập nhật trong cảnh. Chọn đối tượng để đọc góc thân/hông/gối và mức thiếu rõ của khớp.
3. **Phân tích cảnh 3D** giữ một khung hình; người, vật và depth đều được suy luận lại trên khung đó. Camera live tạm ngừng AI để tránh tranh CPU.
4. Xem bề mặt màu / đám mây điểm, xoay cảnh hoặc đối chiếu ở góc camera. Vùng chọn dùng hộp ảnh, không phải segmentation.
5. Xuất JSON (dữ liệu + giả định) hoặc PLY (điểm màu ở độ phân giải bản đồ sâu). **Tiếp tục camera** bỏ snapshot cũ và trở lại live.

## Các thành phần

- `inference-worker.js`: TF.js 4.22 / WASM một luồng; BlazePose GHUM Full ở Cân bằng/Chi tiết, Lite ở Nhanh. 33 điểm 2D + body-relative 3D; giữ đủ 33 điểm và ánh xạ 17 điểm tương thích. Mất pose: thử padding có ghi nhận giới hạn ảnh, rồi MoveNet MultiPose 2D dự phòng. Khi chân thiếu rõ hoặc cảnh có nhiều hộp người, kiểm tra chéo khớp GHUM với MoveNet; nếu không thống nhất, bỏ kết quả 3D và dùng khớp 2D riêng từng người. Không trình bày dự phòng 2D như kết quả 3D GHUM. Khớp ngoài ảnh bị hạ độ tin cậy. COCO-SSD lite/V2 cho vật; quét 4 vùng chồng lấn tùy chọn, NMS theo lớp.
- `depth-worker.js`: Transformers.js 3.8.1 + Depth Anything V2 Small ONNX q8, WASM một luồng. Chỉ tải khi yêu cầu. Giữ tỷ lệ ảnh, giới hạn cạnh 252/392/518 px, kích thước chia hết cho 14. Có tiến độ, hủy và timeout.
- `cv-core.js`: tracking theo IoU/vị trí, làm mượt khớp 2D/3D, xác nhận nhãn live qua 3 lượt; tư thế từ góc khớp 3D và thân so với trục đứng camera; thiếu chân thì không khẳng định đứng/ngồi. Tách mô tả chồng ảnh người–ghế khỏi kết luận có che khuất. Ghép hộp người có kiểm tra đầu để tránh gộp hai người do tay chồng ảnh.
- Độ sâu nghịch đảo được chuẩn hóa percentile 2–98, đổi sang dải hiển thị 1.2–8. Khi có thân người đủ rõ, nhân toàn trường với một hệ số dựa trên chiều dài thân giả định để neo khung xương và bề mặt vào cùng tỉ lệ. Đây vẫn không phải phép đo mét.
- `renderer.js`: Three.js 0.170 với 33 khớp, bàn tay/bàn chân, thân, nét đứt vàng cho điểm thiếu tin cậy; mesh màu + điểm ở ranh giới, bỏ tam giác có chênh sâu lớn. Canvas dự phòng có cùng dữ liệu 3D, chỉ vẽ khi thay đổi. Geometry/vật liệu được tái sử dụng hoặc dispose. Mật độ xem giới hạn cạnh 180 (WebGL), 112 (Canvas) cả cho ảnh dọc.
- `app.js`: một lượt inference camera tại một thời điểm, không tích hàng đợi; session guard bỏ kết quả cũ khi đổi nguồn/hủy. Snapshot đồng bộ, biểu đồ depth, quan hệ tương đối, PLY/JSON, dừng camera/worker khi thoát. 7 cảnh tư thế tổng hợp ghi rõ là demo.

## Ý nghĩa và giới hạn

- Đây là ước lượng 3D từ một camera RGB, không phải RGB-D/stereo, SLAM, photogrammetry hoặc mesh kín.
- GHUM 3D là mô hình cơ thể quanh hông. Đặt vào thế giới dùng chiều cao/FOV/camera giả định. Camera nghiêng ảnh hưởng nhãn nghiêng/ngả; chưa có hiệu chuẩn ngoại tại hoặc đo mặt sàn.
- Bề mặt chỉ chứa vùng nhìn thấy của một ảnh. Không phục hồi mặt sau, người/vật bị che hoàn toàn hoặc cả căn phòng ngoài góc chụp. Chưa semantic-segment tường/sàn/trần, chưa tách mask từng vật.
- Độ tin cậy của landmark không chứng minh điểm đó thực sự nhìn thấy. Nét đứt là dự đoán thiếu rõ; tất cả khớp và độ sâu đều có thể sai. Không gán ngồi chỉ do có ghế.
- “Đứng”, “có vẻ ngồi”, “ngồi xổm”, “cúi”, “nghiêng bên”, “ngả sau”, “có vẻ nằm”, “chùng chân” là luật hình học, không có tuyên bố accuracy đã xác thực trên dữ liệu của người dùng. Một số tư thế chuyển tiếp/che khuất vẫn trả chưa rõ.
- Chế độ 3D có một người chính; những người khác có thể dùng hộp COCO. Chế độ tốc độ có tối đa 6 bộ khớp 2D. ID chỉ dùng trong phiên, có thể đổi khi giao cắt.
- Depth chỉ chạy theo yêu cầu. Chưa kiểm chứng camera thực hoặc GPU WebGL của máy người dùng; điều kiện sáng, CPU, trình duyệt và mạng ảnh hưởng kết quả.

## Kiểm tra

```sh
node tests/core.test.cjs
node --test tests/depth-body.test.cjs
node --input-type=module --check < dist/app.js
node --input-type=module --check < dist/renderer.js
node --input-type=module --check < dist/depth-worker.js
node --check dist/inference-worker.js
```

Pure tests: tư thế 2D cũ, ID/TTL/NMS; ngồi/ngả 3D; chân thiếu rõ không thành ngồi vì ghế; giữ tọa độ z/33 điểm; giảm confidence khi khớp mất; thứ tự inverse depth; xuất PLY/crop; không nối mesh qua discontinuity; không gộp hai người do tay chồng ảnh; giới hạn mật độ ảnh dọc.

Browser QA 2026-11-12: model GHUM thật và Depth Anything q8 thật chạy WASM trong worker; fixture `pose.jpg` của TensorFlow có 33 tọa độ 3D không phẳng; ảnh nửa thân có hai người của Ultralytics phát hiện trường hợp GHUM ghép nhầm khớp; bước kiểm tra chéo đã chuyển đúng sang hai bộ khớp 2D và không kết luận tư thế chân. Ảnh đứng trong phòng trích từ video test TensorFlow giữ đủ 33 khớp 3D, nhãn Đứng, cùng bản đồ 140×252. Depth 392×224 chạy hoàn tất; PLY 87.808 điểm đã đối chiếu số dòng, tọa độ hữu hạn và màu. Hủy phân tích, chạy lại, chế độ nhiều người, vùng chọn và bố cục 375 px không tràn ngang được kiểm tra. Snapshot người/vật/depth, scene overlay và JSON được kiểm tra trên Canvas fallback. Các lần warm inference quan sát được trên ảnh landscape: pose khoảng 160–220 ms với Lite; depth 252 px khoảng 0.5 giây. Đây là số mẫu trên môi trường kiểm thử, không phải benchmark hoặc cam kết FPS trên máy người dùng. Cloud browser không cung cấp WebGL nên đường WebGL chưa được kiểm chứng bằng GPU thật.

Ảnh/video kiểm thử công khai dùng tạm ngoài sản phẩm, không đóng gói vào site. Tài liệu mô hình:
- https://github.com/tensorflow/tfjs-models/tree/master/pose-detection/src/blazepose_tfjs
- https://huggingface.co/onnx-community/depth-anything-v2-small
- https://github.com/tensorflow/tfjs-models/tree/master/coco-ssd

## v5 — Geometry without camera imagery

- 3D scene uses neutral geometry (or semantic label colors), never camera RGB. Camera/image stays only in source preview. No background frame is copied on the render loop.
- People use head, neck, torso volume and thicker articulated limbs in WebGL; Canvas fallback uses projected filled shapes. Representative furniture remains procedural and approximate, not recovered CAD geometry.
- GHUM z offsets are combined with pixel-ray x/y projection, so joints align with the source image. Default view is the camera; world geometry is constrained to its frustum. High-confidence limbs crossing frame edges are clipped, not extended into invisible space. Low-confidence joints are hidden; no inferred ghost limbs.
- Out-of-frame keypoints are excluded from posture and depth references. Shoulder width provides a relative-depth fallback for upper-body crops. Close-up and occluded samples are available in the demo selector.
- Existing pretrained models are unchanged. No training/fine-tuning was performed: no labeled training/evaluation dataset was supplied. Accuracy on a real webcam, all body shapes, occlusion and furniture detail remains unmeasured. Depth is relative, not a complete room scan.

Validation: core tests passed; 12 depth/body tests passed including pixel reprojection, crop uncertainty and camera-frustum clipping. Browser checks exercised cropped/occluded synthetic samples in Canvas; cloud browser WebGL is disabled, so GPU rendering was not visually validated. `docs/v5-preview.jpg` is a synthetic demonstration, not an AI accuracy benchmark.

## v6 — Body surface, silhouette and semantic scene boundaries

The new `reconstruction.js` constructs an articulated, capped surface mesh with torso cross-sections oriented by shoulders/hips, tapered limbs, head/neck, and visible GHUM hand/foot landmarks. It runs in both WebGL and Canvas. It is a procedural anatomical reconstruction, **not SMPL, HMR2, a learned dense body mesh, or a measured body scan**. The front silhouette supports widths; thickness and unseen cross-sections remain bounded priors.

`body-worker.js` loads official pretrained BodyPix through TensorFlow body-segmentation 1.0.2. Its 24 part labels support contiguous visible limb/trunk width estimates. It runs in a separate worker from pose/object inference, with no task queue. Input is capped at 640 px for balanced/detail and 384 px for fast. Lower-resolution trials lost visible limb regions on the test image, so balanced retains 640 px. CPU execution is intentional: BodyPix's integer BatchMatMul decoder is unsupported by the current WASM backend. Shape data expires after max(12 seconds, four measured inference times), and association requires agreement with current tracked pose. It is not identity tracking. A mask preview and per-task timing make the result inspectable. Detail pose now selects BlazePose Heavy; balanced remains Full and fast Lite. No weights were trained/fine-tuned in this update.

Scene reconstruction removes triangles crossing semantic labels; synchronized person masks exclude the person from the scene surface. Sky is excluded as nonphysical surface. Robust plane fitting is restricted to wall/floor/ceiling, with >=72% support, and correction stays on camera rays. It does not fabricate hidden walls/furniture or fuse a room scan. Live depth and live people remain asynchronous; stale masks are deliberately not applied to live depth. Canvas now depth-sorts body, furniture and surface triangles together. PLY exports the filtered current scene; JSON v6 includes body mesh positions/indices.

Validation: existing core suite and 17 Node tests passed. New tests cover volume, rotation, missing limbs, foreground-only width estimates, plane-fit gating and semantic-boundary/person-mask rejection. Actual pretrained BodyPix ran on Google's public `https://storage.googleapis.com/mediapipe-assets/pose.jpg`: exported nonempty width coefficients and a 714-vertex mesh including component caps. Initial 384 px separate-worker inference measured 618–709 ms on this test host; balanced input was subsequently restored to 640 px because 384/512 px masks missed more limb pixels; this is not a user-device performance guarantee. Actual Depth Anything and SegFormer ran on the same image, recognizing sky/sea/sand/person. Camera workflow was additionally exercised using a 10 FPS canvas stream of that image: pose continued while BodyPix ran, live depth updated, freeze/resume succeeded. This is not a live webcam accuracy benchmark. Cloud browser WebGL was disabled; Canvas was visually verified, WebGL source syntax checked only. Structural plane geometry was tested synthetically, not benchmarked against measured rooms.

Final 640 px separate-worker check: BodyPix completed in 1758 ms after model loading on this host; pose inference remained separately reported at 125 ms. Mask is visibly imperfect (some limbs fragmented), and the model therefore still uses anatomical priors wherever no contiguous matching region is available. `docs/v6-real-image.jpg` shows the actual test-image reconstruction, not a synthetic pose or a claim of ground-truth accuracy.
