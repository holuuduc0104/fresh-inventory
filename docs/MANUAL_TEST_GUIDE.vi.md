# Hướng dẫn kiểm thử thủ công (Fresh Inventory)

Tài liệu này hướng dẫn kiểm thử toàn bộ luồng nghiệp vụ chính trên giao diện web `apps/web`, dùng để tự kiểm thử và làm nền cho bảng test case trong báo cáo đồ án. Toàn bộ chữ trên giao diện là tiếng Anh; hướng dẫn này viết bằng tiếng Việt. Không ghi mật khẩu thật vào tài liệu.

---

## 1. Chuẩn bị môi trường

1. **Khởi động cơ sở dữ liệu và dịch vụ ML**:
   ```bash
   docker compose up -d db ml
   ```
   Kiểm tra dịch vụ ML trả lời tại `http://localhost:8000/health`.

2. **Đặt lại dữ liệu demo về trạng thái sạch**:
   ```bash
   npm --prefix apps/api run demo:reset -- --yes
   ```
   (Tùy chọn khi muốn có nhiều đề xuất và đủ các loại cờ rủi ro hơn: chạy thêm `seed:demo-stock` với `-- --spread` hoặc `-- --cover-days 1 --spread` sau khi reset.)

3. **Chạy API (`apps/api`) và Web (`apps/web`)**:
   ```bash
   # Terminal 1
   npm --prefix apps/api run start:dev

   # Terminal 2
   npm --prefix apps/web run dev
   ```
   - Giao diện web: `http://localhost:3000`
   - Swagger API để kiểm tra chéo: `http://localhost:3001/docs` (hoặc cổng cấu hình trong `apps/api/.env`).

4. **Tài khoản kiểm thử theo vai trò**:
   - Administrator (`A`): `admin@freshinventory.local`
   - Inventory Manager (`M`): `manager@freshinventory.local`
   - Purchasing Staff (`P`): `purchasing@freshinventory.local`
   - Mật khẩu phát triển: đọc từ biến môi trường hoặc tệp seed cục bộ (`apps/api/prisma/seed.ts` / cấu hình `.env` của bạn). Không lưu mật khẩu vào tài liệu hay báo cáo.

---

## 2. Kịch bản kiểm thử chi tiết

### TC-01: Đăng nhập, đăng xuất và chuyển hướng khi chưa xác thực
- **Mục đích**: Đảm bảo bảo vệ route bằng cookie `httpOnly`, đăng nhập/đăng xuất đúng và thông báo lỗi rõ ràng.
- **Vai trò**: Chưa đăng nhập, sau đó thử lần lượt `A`, `M`, `P`.
- **Các bước**:
  1. Truy cập trực tiếp `http://localhost:3000/dashboard`, `/purchase-orders`, `/inventory` khi chưa đăng nhập.
  2. Thử đăng nhập sai mật khẩu.
  3. Đăng nhập bằng tài khoản `manager@freshinventory.local`.
  4. Kiểm tra thanh trên cùng (tên người dùng, vai trò, `Business date: 18 Jul 2017`).
  5. Bấm **Sign out**.
- **Kết quả mong đợi**:
  - Truy cập route được bảo vệ khi chưa đăng nhập bị chuyển hướng về `/login`.
  - Sai mật khẩu hiển thị `"Email or password is incorrect."`.
  - Đăng nhập thành công vào `/dashboard`, cookie phiên không đọc được bằng `document.cookie`.
  - Đăng xuất quay về `/login` và không thể quay lại `/dashboard` khi chưa đăng nhập.
- **Kiểm tra chéo**: DevTools -> Application -> Cookies (xác nhận cờ `HttpOnly`), Console -> `document.cookie` không chứa JWT.

### TC-02: Phân quyền menu và nút hành động theo vai trò
- **Mục đích**: Đảm bảo giao diện ẩn/hiện hành động đúng theo vai trò và xử lý `403` từ API.
- **Vai trò**: `A`, `M`, `P`.
- **Các bước**:
  1. Đăng nhập lần lượt bằng `A`, `M`, `P`.
  2. Quan sát menu bên trái trên cả 3 vai trò: `Dashboard`, `Forecasts`, `Recommendations`, `Purchase orders`, `Inventory`.
  3. Kiểm tra nút **Run forecast** và **Close day** trên `/dashboard`.
  4. Kiểm tra nút hành động trên `/recommendations`, `/purchase-orders` và `/purchase-orders/[id]`.
- **Kết quả mong đợi**:
  - Cả 3 vai trò đều thấy đủ 5 mục menu.
  - `A` và `M`: thấy **Run forecast**, **Close day**, nút duyệt/sửa/từ chối trên Recommendations; `M` **không** thấy nút **Create order**, **Create all orders**, **Receive goods**, **Cancel order**.
  - `P`: **không** thấy **Run forecast**, **Close day**, nút duyệt/sửa/từ chối; **có** thấy nút **Create order**, **Create all orders**, **Receive goods**, **Cancel order**.
  - `A`: thấy đầy đủ nút của cả hai phía.

### TC-03: Chạy dự báo từ Dashboard
- **Mục đích**: Tạo lượt dự báo và đề xuất đặt hàng mới từ dữ liệu thật qua dịch vụ ML.
- **Vai trò**: `M` (hoặc `A`).
- **Các bước**:
  1. Tại `/dashboard` (trạng thái sạch sau reset), xác nhận xuất hiện trạng thái rỗng `"No forecast yet"`.
  2. Bấm **Run forecast** -> đọc hộp xác nhận -> bấm **Run forecast**.
  3. Chờ tiến trình hoàn tất (vài giây đến vài chục giây).
- **Kết quả mong đợi**:
  - Xuất hiện thông báo `"Forecast finished"` (toast).
  - Câu tóm tắt đầu trang hiện số lượng đề xuất chờ duyệt, số mặt hàng có nguy cơ thiếu hàng (`may run out`) và hết hạn (`may expire`).
  - Bảng **By product family** hiển thị đầy đủ nhóm hàng, cột **Suggested units** có thanh ngang và cột **Items flagged** có biểu tượng hình học + chữ.
- **Kiểm tra chéo**:
  ```sql
  SELECT id, status, origin_date, rows_written, skipped_count FROM forecast_runs ORDER BY id DESC LIMIT 3;
  SELECT COUNT(*) AS rec_count FROM replenishment_recommendations WHERE run_id = (SELECT MAX(id) FROM forecast_runs WHERE status='succeeded');
  ```

### TC-04: Xem trang Forecasts
- **Mục đích**: Kiểm tra biểu đồ doanh số lịch sử, đường dự báo 7 ngày và tham số vận hành hiệu lực.
- **Vai trò**: `M`, `P` hoặc `A`.
- **Các bước**:
  1. Mở `/forecasts`, chọn một cặp cửa hàng và sản phẩm.
  2. Kiểm tra biểu đồ đường (đoạn thẳng), đường dọc nét đứt `Business date`, dải likely range và tooltip khi rê chuột.
  3. Kiểm tra bảng 7 ngày bên dưới (`Date`, `Low`, `Expected`, `High`) và khối tham số hiệu lực (`Delivery takes N days`, `Shelf life N days`, `Ordered in multiples of N`).
- **Kết quả mong đợi**:
  - Dải likely range luôn bao quanh giá trị Expected.
  - Đổi sang sản phẩm khác thì biểu đồ, bảng và tham số cập nhật ngay.
  - Không có lỗi console.
- **Kiểm tra chéo**: `GET /forecasts?store_id=...&product_id=...` và `GET /product-parameters/effective?store_id=...&product_id=...` trên Swagger.

### TC-05: Lọc, duyệt, sửa số lượng, từ chối và duyệt hàng loạt trên Recommendations
- **Mục đích**: Kiểm tra toàn bộ thao tác xét duyệt đề xuất.
- **Vai trò**: `M` (hoặc `A`).
- **Các bước**:
  1. Mở `/recommendations`, lọc theo Store, Family, Risk flag hoặc ô tìm kiếm SKU.
  2. Bấm một dòng để mở panel bên phải -> kiểm tra `StockGauge` lớn, câu giải thích và mục gập `"How this was calculated"`.
  3. Sửa số lượng (**Change quantity**) kèm lý do -> lưu.
  4. Duyệt (**Approve**) một đề xuất có số lượng > 0 (gồm cả dòng vừa sửa).
  5. Từ chối (**Reject**) một đề xuất kèm lý do.
  6. Chọn nhiều dòng pending -> bấm **Approve selected (n)**.
- **Kết quả mong đợi**:
  - Dòng sửa hiển thị `"Changed from X"` ngay dưới số lượng mới và giữ trạng thái `Pending` cho đến khi duyệt/từ chối.
  - Toast xác nhận dùng cùng động từ (`"Quantity changed"`, `"Approved"`, `"Rejected"`).
  - Sau khi duyệt, trạng thái chuyển sang `Approved`.
  - Bảng hiển thị gọn, không lỗi console.
- **Kiểm tra chéo**:
  ```sql
  SELECT id, status, recommended_qty, final_qty, decision_reason FROM replenishment_recommendations WHERE decided_at IS NOT NULL OR edited_at IS NOT NULL LIMIT 10;
  ```

### TC-06: Tạo đơn đặt hàng từ nhóm Ready to order (một đơn và tất cả)
- **Mục đích**: Chuyển đề xuất đã duyệt thành PO theo đúng nhóm `(cửa hàng, ngày giao dự kiến)`.
- **Vai trò**: `P` (hoặc `A`).
- **Các bước**:
  1. Mở `/purchase-orders`.
  2. Trong phần **Ready to order**, bấm **Review items** ở một nhóm để kiểm tra danh sách sản phẩm và ghi chú `"Changed from X"` nếu có sửa số lượng.
  3. Bấm **Create order** -> kiểm tra hộp xác nhận (Store, Delivery on, Items, Total units) -> bấm **Create order**.
  4. Nếu còn nhiều nhóm, bấm **Create all orders (n)** -> xác nhận -> theo dõi tiến độ tạo từng đơn.
- **Kết quả mong đợi**:
  - Toast `"Order PO-XXXXXX created"` kèm liên kết **View order**.
  - Đơn mới xuất hiện ở bảng **Orders** với trạng thái `Ordered`, tiến độ nhận `0 / X`.
  - Nhóm vừa đặt biến mất khỏi **Ready to order**; khi hết nhóm thì hiện trạng thái rỗng kèm nút mở `/recommendations`.
  - Quay lại `/recommendations`, lọc `Approved` -> các đề xuất đã đặt hiển thị trạng thái **Ordered** kèm liên kết mã PO và nút **View order** trong panel chi tiết.
- **Kiểm tra chéo**:
  ```sql
  SELECT id, store_id, status, order_date, expected_delivery_date FROM purchase_orders ORDER BY id DESC LIMIT 10;
  ```

### TC-07: Xem chi tiết đơn và hủy đơn chưa nhận
- **Mục đích**: Kiểm tra trang chi tiết PO và việc hủy đơn trả đề xuất về lại Ready to order.
- **Vai trò**: `P` (hoặc `A`).
- **Các bước**:
  1. Từ bảng **Orders**, bấm một đơn ở trạng thái `Ordered` (chưa nhận hàng).
  2. Kiểm tra tiêu đề `PO-XXXXXX`, metadata, bảng dòng hàng và hai nút **Cancel order**, **Receive goods**.
  3. Bấm **Cancel order** -> đọc hộp xác nhận -> xác nhận **Cancel order**.
- **Kết quả mong đợi**:
  - Toast `"Order cancelled"`, trạng thái đổi thành `Cancelled`, các nút hành động biến mất.
  - Quay lại `/purchase-orders`: các đề xuất của đơn đã hủy xuất hiện lại trong **Ready to order** (nếu vẫn thuộc lượt dự báo mới nhất).
- **Kiểm tra chéo**: `SELECT purchase_order_item_id, recommendation_id FROM purchase_order_items WHERE purchase_order_id = <id>;` (`recommendation_id` phải là `NULL`).

### TC-08: Nhận hàng một phần rồi nhận nốt
- **Mục đích**: Xác nhận luồng `Ordered -> Partly received -> Received`, tính hạn dùng mặc định và tạo lô tồn kho gắn PO.
- **Vai trò**: `P` (hoặc `A`).
- **Các bước**:
  1. Mở một đơn ở trạng thái `Ordered` -> bấm **Receive goods**.
  2. Kiểm tra cột **Expiry date** đã điền sẵn ngày mặc định theo `business_date + shelf_life_days` và có dòng chú thích shelf life.
  3. Sửa ô **Receiving now** của một dòng thành một nửa số còn lại (các dòng khác đặt `0` nếu chỉ muốn test 1 dòng) -> bấm **Receive goods**.
  4. Kiểm tra trang chi tiết PO: trạng thái chuyển sang `Partly received`, mục **Receipt history** hiện lô vừa nhận, nút **Cancel order** đã biến mất.
  5. Bấm **Receive goods** lần nữa -> bấm **Fill all remaining** -> bấm **Receive goods**.
- **Kết quả mong đợi**:
  - Lần 1: toast `"Goods received"`, trạng thái `Partly received`, `Remaining` giảm đúng bằng số đã nhận.
  - Lần 2: toast `"Goods received"`, trạng thái `Received`, không còn nút hành động.
  - **Receipt history** hiển thị đủ các lần nhận (ngày, sản phẩm, số lượng, hạn dùng, mã lô).
- **Kiểm tra chéo**:
  ```sql
  SELECT batch_code, quantity_received, quantity_on_hand, received_at, expiry_date, purchase_order_item_id
  FROM inventory_batches WHERE purchase_order_item_id IS NOT NULL ORDER BY id DESC LIMIT 10;
  ```

### TC-09: Xem tồn kho trên Inventory trước và sau khi nhận hàng
- **Mục đích**: Kiểm tra trang `/inventory`, bộ lọc và nguồn gốc lô hàng trong panel chi tiết.
- **Vai trò**: `A`, `M`, hoặc `P`.
- **Các bước**:
  1. Mở `/inventory`, lọc theo cửa hàng, nhóm hàng hoặc tìm SKU của sản phẩm sắp nhận ở TC-08. Ghi lại `In stock`.
  2. Bấm vào dòng để mở panel **Batches** -> kiểm tra cột `Source` (`Demo stock`, `Manual` hoặc liên kết `PO-XXXXXX`).
  3. Thực hiện nhận hàng ở TC-08, sau đó tải lại `/inventory` và mở lại panel của cùng sản phẩm.
- **Kết quả mong đợi**:
  - `In stock` tăng đúng bằng số lượng vừa nhận.
  - Panel **Batches** xuất hiện lô mới với `Source` là liên kết `PO-XXXXXX` bấm được về trang chi tiết đơn.
  - Các lô hết hạn hoặc sắp hết hạn hiển thị nhãn hình học + chữ (`Expired` / `Expiring soon`), không chỉ dựa vào màu.
- **Kiểm tra chéo**: `GET /inventory/stock?store_id=...&product_id=...` và `GET /inventory/batches?store_id=...&product_id=...`.

### TC-10: Close day (không tự nhận hàng) và kiểm tra phần Yesterday
- **Mục đích**: Kiểm tra chuyển ngày nghiệp vụ, trừ tồn FIFO, hết hạn lô và bảo toàn số lượng.
- **Vai trò**: `M` (hoặc `A`).
- **Các bước**:
  1. Tại `/dashboard`, bấm **Close day**.
  2. Kiểm tra hộp thoại `"Close 18 Jul 2017 and move to 19 Jul 2017?"`, đảm bảo ô `"Receive orders that are due automatically (demo shortcut)"` **mặc định không được chọn**.
  3. Giữ nguyên không chọn -> bấm **Close day**.
  4. Kiểm tra hộp tóm tắt kết thúc ngày (Sales, Sold from stock, Short, Expired, Received, Fill rate và bảng theo nhóm hàng).
  5. Bấm **Done**.
- **Kết quả mong đợi**:
  - Thanh trên cùng đổi thành `Business date: 19 Jul 2017`.
  - Xuất hiện banner đầu trang: `"The business date moved to 19 Jul 2017. Run a new forecast to get today's suggestions."`.
  - Xuất hiện phần **Yesterday** khớp với số liệu trong bản tóm tắt vừa đóng.
  - Mục `Open orders` hiển thị đúng số đơn chưa nhận và tổng số lượng còn lại.
- **Kiểm tra chéo**:
  ```sql
  SELECT business_date, SUM(sales_units) AS sales, SUM(fulfilled_units) AS fulfilled,
         SUM(lost_units) AS lost, SUM(expired_units) AS expired
  FROM daily_closings GROUP BY business_date ORDER BY business_date DESC LIMIT 5;
  ```

### TC-11: Banner dự báo cũ và chạy lại dự báo ngày mới
- **Mục đích**: Xác nhận banner nhắc chạy dự báo xuất hiện sau Close day và tự mất sau khi chạy forecast mới.
- **Vai trò**: `M` (hoặc `A`), kiểm tra thêm bằng `P`.
- **Các bước**:
  1. Sau TC-10, kiểm tra banner trên `/dashboard` và thông báo trên `/purchase-orders`.
  2. Đăng nhập bằng `P` để xác nhận `P` chỉ thấy chữ nhắc (không thấy nút **Run forecast**).
  3. Đăng nhập lại `M`, bấm **Run forecast** trên banner và chờ hoàn tất.
- **Kết quả mong đợi**:
  - Sau khi dự báo mới hoàn tất, banner biến mất.
  - Câu tóm tắt đầu trang cập nhật số lượng đề xuất mới cho `19 Jul 2017`.

### TC-12: Close day có bật tự nhận đơn đến hạn
- **Mục đích**: Kiểm tra lối tắt demo `auto_receive_due = true` cho phép mô phỏng nhanh nhiều ngày.
- **Vai trò**: `M` (hoặc `A`).
- **Các bước**:
  1. Đảm bảo có ít nhất 1 PO ở trạng thái `Ordered` có ngày giao `<= ngày nghiệp vụ + 1`.
  2. Tại `/dashboard`, bấm **Close day** -> tích chọn `"Receive orders that are due automatically (demo shortcut)"` -> bấm **Close day**.
- **Kết quả mong đợi**:
  - Bản tóm tắt báo số đơn đã tự động nhận (`Received > 0`).
  - Đơn đến hạn chuyển sang trạng thái `Received`; đơn chưa đến hạn vẫn ở `Ordered`.

### TC-13: Vòng lặp nhiều ngày liên tiếp
- **Mục đích**: Xác nhận luồng vận hành ổn định qua nhiều ngày (`Forecast -> Approve -> PO -> Receive -> Close day`).
- **Vai trò**: `M` và `P` (hoặc `A`).
- **Các bước**: Lặp lại TC-03 -> TC-05 -> TC-06 -> TC-08 -> TC-10 cho 2 đến 3 ngày liên tiếp.
- **Kết quả mong đợi**:
  - Ngày nghiệp vụ tăng đều (`18 Jul -> 19 Jul -> 20 Jul`).
  - Phần **Yesterday** luôn hiển thị ngày vừa đóng gần nhất.
  - Không có lỗi `500` hoặc mất khớp số lượng tồn kho.

### TC-14: Kiểm tra các trường hợp lỗi nghiệp vụ
- **Mục đích**: Đảm bảo thông báo lỗi rõ ràng ở cả giao diện và API.
- **Vai trò**: `P`, `M`, `A`.
- **Các bước**:
  1. Trên trang **Receive goods**, nhập `Receiving now` lớn hơn `Remaining` -> bấm **Receive goods**.
  2. Chọn `Expiry date` nhỏ hơn hoặc bằng ngày nghiệp vụ -> bấm **Receive goods**.
  3. Gọi API `POST /goods-receipts` (qua Swagger) với số lượng vượt `Remaining` (`400`) và cho đơn đã hủy (`409`).
  4. Gọi API `PATCH /purchase-orders/:id/cancel` cho đơn đã nhận một phần (`409`).
  5. Gọi API `POST /purchase-orders` với đề xuất từ lượt dự báo cũ (`409`, `run superseded`).
  6. Đặt `business_date` tới ngày cuối `2017-08-15` (bằng `A` qua Swagger `PATCH /system/business-date`) -> mở `/dashboard`.
- **Kết quả mong đợi**:
  - Giao diện chặn nhập vượt và chọn hạn dùng sai ngay tại dòng.
  - API trả đúng mã lỗi `400` / `409` kèm thông báo dễ hiểu.
  - Ở ngày cuối `2017-08-15`, nút **Close day** bị vô hiệu hóa và có thông báo `"The demo period has ended. There is no sales data after 15 Aug 2017."`.

### TC-15: Truy cập trực tiếp URL không đủ quyền
- **Mục đích**: Đảm bảo người dùng không gặp màn hình trắng khi mở URL vượt quyền.
- **Vai trò**: `M`.
- **Các bước**:
  1. Đăng nhập `manager@freshinventory.local`.
  2. Truy cập trực tiếp `/purchase-orders/<id>/receive` của một đơn đang mở.
- **Kết quả mong đợi**:
  - Hiển thị thông báo `"You do not have access to this page."` kèm nút quay về trang chi tiết đơn, không có lỗi trắng hay crash console.

### TC-16: Ngày nghiệp vụ trên Purchase orders và Combobox trên Forecasts
- **Mục đích**: Kiểm tra cột `Created` của PO hiển thị ngày nghiệp vụ (`order_date`) và trang `Forecasts` gộp bộ lọc sản phẩm thành một combobox duy nhất.
- **Vai trò**: `A`, `P`.
- **Các bước**:
  1. Ở ngày nghiệp vụ `18 Jul 2017`, tạo một PO mới từ `Ready to order`.
  2. Mở `/purchase-orders` và bấm vào đơn vừa tạo để xem `/purchase-orders/[id]`.
  3. Mở `/forecasts`, bấm vào ô `Item`, gõ một mã SKU (ví dụ `108698`) hoặc tên nhóm hàng rồi chọn từ danh sách thả xuống.
- **Kết quả mong đợi**:
  - Cột `Created` ở danh sách PO và dòng `Created` ở chi tiết PO hiển thị `18 Jul 2017` (không hiển thị năm thực).
  - Trang `Forecasts` chỉ có một combobox `Item` (vừa gõ tìm vừa chọn) cạnh bộ lọc `Store`, biểu đồ và bảng dự báo cập nhật đúng mặt hàng đã chọn.

### TC-17: Quản trị sản phẩm và tham số vận hành (`/admin/products`)
- **Mục đích**: Kiểm tra Administrator chỉnh tham số mặc định/ghi đè theo cửa hàng và quy tắc chặn tắt hoạt động khi còn đơn mở hoặc đề xuất chờ duyệt.
- **Vai trò**: `A`.
- **Các bước**:
  1. Đăng nhập `admin@freshinventory.local` -> mở menu `Admin -> Products`.
  2. Lọc theo nhóm hàng hoặc tìm theo SKU, bấm **Edit parameters** trên một sản phẩm -> sửa `Lead time`, `Shelf life`, `Shortage cost`, `Waste cost`, `Order multiple` -> **Save defaults**.
  3. Thêm một **Store override** cho một cửa hàng -> lưu -> xóa override vừa thêm.
  4. Thử nhập số âm hoặc `0` để kiểm tra thông báo lỗi hợp lệ.
  5. Khi đang có đề xuất `pending` hoặc PO chưa nhận đủ chứa sản phẩm đó, bấm **Deactivate** trên sản phẩm.
- **Kết quả mong đợi**:
  - Lưu tham số mặc định và store override thành công; xóa override thành công.
  - Giá trị không hợp lệ bị chặn ở form với thông báo rõ ràng.
  - Bấm **Deactivate** khi còn đề xuất `pending` hoặc PO mở trả về `409` kèm thông báo nêu rõ lý do và trạng thái sản phẩm giữ nguyên `Active`.

### TC-18: Quản trị cửa hàng (`/admin/stores`)
- **Mục đích**: Kiểm tra Administrator sửa tên cửa hàng và quy tắc chặn tắt hoạt động cửa hàng khi còn PO mở.
- **Vai trò**: `A`.
- **Các bước**:
  1. Mở `Admin -> Stores`.
  2. Bấm **Edit** trên một cửa hàng, đổi tên rồi lưu; sau đó đổi lại tên ban đầu.
  3. Khi cửa hàng đang có PO ở trạng thái `Ordered` hoặc `Partly received`, bấm **Deactivate**.
- **Kết quả mong đợi**:
  - Đổi tên cửa hàng thành công và cập nhật ngay trong bảng.
  - Tắt hoạt động cửa hàng đang có PO mở trả về `409` với thông báo rõ ràng; cửa hàng không có PO mở tắt/bật lại bình thường.

### TC-19: Quản trị người dùng, đặt lại mật khẩu và khóa tài khoản (`/admin/users`)
- **Mục đích**: Kiểm tra tạo người dùng, đổi vai trò, quy tắc mật khẩu tối thiểu 10 ký tự, không tự khóa/hạ quyền chính mình, luôn còn ít nhất 1 Admin hoạt động, và từ chối token ngay khi bị khóa.
- **Vai trò**: `A` (kèm tài khoản thử nghiệm mới tạo).
- **Các bước**:
  1. Mở `Admin -> Users`, bấm **Add user**, tạo một tài khoản `Inventory manager` mới với mật khẩu dài ít nhất 10 ký tự.
  2. Đăng nhập tài khoản mới ở một phiên khác (hoặc qua API) để lấy session/token hợp lệ.
  3. Quay lại phiên `admin@freshinventory.local`: bấm **Reset password** cho tài khoản mới (thử nhập dưới 10 ký tự để kiểm tra báo lỗi, sau đó nhập >= 10 ký tự); bấm **Lock** để khóa tài khoản mới.
  4. Thử bấm **Lock** hoặc hạ quyền chính tài khoản `admin@freshinventory.local` (nếu là Admin hoạt động duy nhất).
  5. Ở phiên của tài khoản vừa bị khóa, thực hiện thao tác hoặc tải lại trang, rồi thử đăng nhập lại.
- **Kết quả mong đợi**:
  - Mật khẩu dưới 10 ký tự bị chặn; đặt lại mật khẩu thành công không hiển thị lại mật khẩu sau khi lưu.
  - Không thể tự khóa hoặc hạ quyền chính mình (`Lock` bị vô hiệu hóa với `(You)` và API trả `409` khi cố hạ/khóa Admin cuối cùng).
  - Token cũ của tài khoản bị khóa bị từ chối `401` ở request kế tiếp (chuyển về `/login`); đăng nhập lại bằng tài khoản đã khóa bị từ chối.

### TC-20: Chặn truy cập Admin và Reports với vai trò không đủ quyền
- **Mục đích**: Kiểm tra phân quyền menu và URL trực tiếp cho `M` và `P`.
- **Vai trò**: `M`, `P`.
- **Các bước**:
  1. Đăng nhập `manager@freshinventory.local`: kiểm tra sidebar không có nhóm `Admin`, mở trực tiếp `/admin/products`, `/admin/stores`, `/admin/users`.
  2. Đăng nhập `purchasing@freshinventory.local`: kiểm tra sidebar không có `Reports` và `Admin`, mở trực tiếp `/reports` và `/admin/products`.
- **Kết quả mong đợi**:
  - `M` thấy `Reports` nhưng bị chặn (`"You do not have access to this page."` hoặc chuyển hướng) ở `/admin/*`.
  - `P` bị chặn ở cả `/reports` và `/admin/*`; gọi API `/reports/*` hoặc `/users` trả `403`.

### TC-21: Báo cáo trạng thái rỗng (`/reports`)
- **Mục đích**: Kiểm tra giao diện `/reports` khi chưa có ngày nào được đóng.
- **Vai trò**: `A` hoặc `M`.
- **Các bước**:
  1. Đưa dữ liệu về trạng thái sạch (`demo:reset -- --yes`).
  2. Đăng nhập `manager@freshinventory.local` -> mở `/reports`.
  3. Lần lượt xem 3 tab: `Daily performance`, `Forecast accuracy`, `Recommendation decisions`.
- **Kết quả mong đợi**:
  - Tab `Forecast accuracy` hiển thị đúng hướng dẫn `"Run a forecast and close at least one day to see accuracy."` kèm nút quay về Dashboard.
  - Không có lỗi console hay lỗi `500`.

### TC-22: Báo cáo sau khi chạy dự báo và đóng nhiều ngày (`/reports`)
- **Mục đích**: Kiểm tra số liệu, biểu đồ và bộ lọc ở cả 3 tab sau khi đóng ít nhất 2–3 ngày.
- **Vai trò**: `A` hoặc `M`.
- **Các bước**:
  1. Chạy `Run forecast`, duyệt/sửa/từ chối một số đề xuất, tạo PO, rồi thực hiện `Close day` (bật hoặc tắt tự nhận đơn) ít nhất 2–3 ngày liên tiếp (mỗi ngày chạy lại dự báo).
  2. Mở `/reports`, kiểm tra tab `Daily performance` (tổng kết giai đoạn, biểu đồ fill rate / waste rate, biểu đồ chi phí ngày & cộng dồn, bảng từng ngày).
  3. Chuyển sang tab `Forecast accuracy` (WAPE tổng thể, độ phủ khoảng P10–P90, biểu đồ theo horizon 1..7, dòng chú thích quy tắc chọn lượt dự báo mới nhất, bảng theo nhóm hàng và theo horizon).
  4. Chuyển sang tab `Recommendation decisions` (tỉ lệ chấp nhận, chênh lệch sửa trung bình, biểu đồ theo trạng thái, bảng theo người dùng và theo nhóm hàng).
  5. Thử lọc theo `Store` và khoảng `Date from` / `Date to`.
- **Kết quả mong đợi**:
  - Biểu đồ dùng đường thẳng nối các điểm, không lỗi hiển thị, số liệu khớp với các ngày đã đóng và các quyết định đã thực hiện.

### TC-23: Xuất CSV từ Reports, Recommendations và Purchase orders
- **Mục đích**: Kiểm tra xuất CSV có UTF-8 BOM, đúng bộ lọc, tên file chuẩn và phạm vi quyền của `P`.
- **Vai trò**: `A`, `M`, `P`.
- **Các bước**:
  1. Với `M` hoặc `A`: bấm **Export CSV** trên từng tab của `/reports`, trên `/recommendations` và trên `/purchase-orders`.
  2. Mở file CSV vừa tải bằng Excel (hoặc kiểm tra 3 byte đầu UTF-8 BOM `EF BB BF`) và kiểm tra tên file dạng `fresh-inventory_<loại>_<business-date>.csv`.
  3. Đăng nhập `purchasing@freshinventory.local`: vào `/purchase-orders` và bấm **Export CSV**.
- **Kết quả mong đợi**:
  - Mọi file tải về thành công với tên `fresh-inventory_<loại>_<business-date>.csv`, mở trong Excel không lỗi ký tự và không bị công thức hóa nếu có chuỗi bắt đầu bằng `=`, `+`, `-`, `@`.
  - File CSV của `P` ở `/purchase-orders` chỉ gồm các đơn do chính tài khoản đó tạo.

### TC-24: Đối chiếu bảo mật và trạng thái sạch trước khi bàn giao
- **Mục đích**: Xác nhận người kiểm thử có thể đưa database về trạng thái sạch giữa các lần chạy.
- **Vai trò**: Quản trị hệ thống / Người kiểm thử.
- **Các bước**:
  1. Chạy `npm --prefix apps/api run demo:reset -- --yes`.
  2. Mở `/dashboard` kiểm tra ngày nghiệp vụ và số liệu.
- **Kết quả mong đợi**:
  - Ngày nghiệp vụ trở về `18 Jul 2017`, `forecast_runs`, `purchase_orders`, `daily_closings` đều về `0`.

---

## 3. Bảng tóm tắt test case (dùng cho báo cáo)

| Mã | Tên kịch bản | Vai trò | Mức ưu tiên |
|---|---|---|---|
| TC-01 | Đăng nhập, đăng xuất và chuyển hướng xác thực | A, M, P | Cao |
| TC-02 | Phân quyền menu và nút hành động theo vai trò | A, M, P | Cao |
| TC-03 | Chạy dự báo từ Dashboard | A, M | Cao |
| TC-04 | Xem trang Forecasts và tham số hiệu lực | A, M, P | Trung bình |
| TC-05 | Lọc, duyệt, sửa số lượng, từ chối và duyệt hàng loạt | A, M | Cao |
| TC-06 | Tạo PO từ Ready to order (một đơn và tất cả) | A, P | Cao |
| TC-07 | Xem chi tiết PO và hủy đơn chưa nhận | A, P | Cao |
| TC-08 | Nhận hàng một phần rồi nhận nốt | A, P | Cao |
| TC-09 | Xem tồn kho Inventory và nguồn gốc lô hàng | A, M, P | Cao |
| TC-10 | Close day không tự nhận hàng và phần Yesterday | A, M | Cao |
| TC-11 | Banner dự báo cũ và chạy lại dự báo ngày mới | A, M, P | Trung bình |
| TC-12 | Close day có bật tự nhận đơn đến hạn | A, M | Trung bình |
| TC-13 | Vòng lặp nghiệp vụ nhiều ngày liên tiếp | A, M, P | Trung bình |
| TC-14 | Kiểm tra các trường hợp lỗi 400/409 và ngày cuối demo | A, M, P | Cao |
| TC-15 | Chặn truy cập trực tiếp `/receive` với vai trò chỉ xem | M | Trung bình |
| TC-16 | Ngày nghiệp vụ trên PO và Combobox trên Forecasts | A, P | Trung bình |
| TC-17 | Quản trị sản phẩm và tham số vận hành (`/admin/products`) | A | Cao |
| TC-18 | Quản trị cửa hàng (`/admin/stores`) | A | Trung bình |
| TC-19 | Quản trị người dùng, đặt lại mật khẩu và khóa tài khoản | A | Cao |
| TC-20 | Chặn truy cập Admin và Reports với vai trò không đủ quyền | M, P | Cao |
| TC-21 | Báo cáo trạng thái rỗng (`/reports`) | A, M | Trung bình |
| TC-22 | Báo cáo sau khi chạy dự báo và đóng nhiều ngày | A, M | Cao |
| TC-23 | Xuất CSV từ Reports, Recommendations và Purchase orders | A, M, P | Cao |
| TC-24 | Đặt lại dữ liệu sạch trước khi bàn giao | A | Trung bình |

---

## 4. Đặt lại dữ liệu demo giữa các lần thử

```bash
npm --prefix apps/api run demo:reset -- --yes
```

Lệnh này chỉ chạy trên database `fresh_inventory` hoặc `*_test`; đặt `business_date` về `2017-07-18`, xóa toàn bộ lượt dự báo, đề xuất, đơn đặt hàng, bản ghi kết thúc ngày và lô tồn kho, sau đó tạo lại tồn kho demo ban đầu. Dữ liệu người dùng, cửa hàng, sản phẩm, tham số và lịch sử bán hàng được giữ nguyên.

---

## 5. Điều cần quan sát

Khi thực hiện kiểm thử thủ công (hoặc thử nghiệm người dùng), hãy ghi chú lại nếu gặp bất kỳ điểm nào sau đây:
- Nhãn hoặc câu giải thích nào khó hiểu đối với nhân viên kho không chuyên về thống kê.
- Độ dài bảng hoặc chữ bị cắt/tràn ngang trên màn hình laptop (1024px–1440px).
- Thời gian chờ khi chạy dự báo hoặc Close day có khiến bạn không chắc hệ thống đang xử lý hay đã dừng.
- Bố cục form nhận hàng (`Receive goods`) khi có nhiều dòng sản phẩm có dễ kiểm tra hạn dùng hay không.
- Các bước chuyển trang (`Recommendations -> Purchase orders -> Receive goods -> Inventory -> Dashboard`) có mạch lạc và dễ tìm đường quay lại không.
