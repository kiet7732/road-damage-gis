# Road Damage GIS

Hệ thống phản ánh, nhận dạng và quản lý hư hỏng mặt đường tích hợp **AI Thị giác máy tính** và **GIS đa cấp** (Mobile Reporter, Mobile Field Engineer, Web Admin).

## Kiến trúc hệ thống

- `apps/mobile-reporter`: Ứng dụng di động dành cho Người dân phản ánh (chụp ảnh hiện trường, gắn GPS/EXIF, AI nhận dạng sơ bộ, theo dõi tiến độ xử lý & bản đồ GIS).
- `apps/mobile-field-engineer`: Ứng dụng di động dành cho Kỹ sư hiện trường (nhận nhiệm vụ theo tỉnh/địa bàn, check-in tọa độ thực địa chống giả mạo GPS, khảo sát và cập nhật minh chứng).
- `apps/web-admin`: Cổng quản trị Web GIS dành cho `system_admin` và `province_officer` (bản đồ nhiệt/điểm, quản lý phản ánh, điều phối kỹ sư, vùng hạn chế giao thông, thống kê và quản lý tài khoản).
- `services/backend-api`: Backend FastAPI, xác thực JWT/Cookie đa vai trò, quản lý nghiệp vụ phản ánh & truy vấn không gian PostGIS/SQLite.
- `services/ai-service`: Dịch vụ AI nhận dạng hư hỏng mặt đường (YOLO).
- `packages/`: Thư viện dùng chung (`api-client`, `mobile-shared`, `shared-constants`).

## Cổng dịch vụ mặc định (Local)

| Thành phần | Địa chỉ | Kiểm tra trạng thái |
|---|---|---|
| Backend API | `http://localhost:5000` | `/health`, `/ready` |
| AI Service | `http://localhost:8001` | `/health`, `/ready` |
| Web Admin | `http://localhost:5173` | — |
| Mobile Web (Expo) | `http://localhost:8081` | — |

## Cài đặt & Chạy nhanh

1. **Cấu hình biến môi trường**
   ```bash
   cp .env.example .env
   ```
   Cập nhật các khóa bảo mật (`JWT_SECRET_KEY`, `POSTGRES_PASSWORD`, `SMTP_PASSWORD` nếu bật OTP Gmail) trong `.env`.

2. **Cài đặt dependencies**
   ```bash
   npm install
   pip install -r services/backend-api/requirements.txt
   pip install -r services/ai-service/requirements.txt
   ```

3. **Khởi chạy toàn bộ dịch vụ (Local)**
   ```bash
   npm run dev:all
   ```
   Hoặc chạy riêng lẻ:
   - Backend API: `npm run dev:backend`
   - AI Service: `npm run dev:ai`
   - Web Admin: `npm run dev:web-admin`
   - Mobile Reporter / Engineer: `npm run start:reporter` hoặc `npm run start:engineer`

4. **Kiểm tra kiểu dữ liệu & Build Web Admin**
   ```bash
   npm run check:types
   npm run build:web-admin
   ```

## Lưu ý bảo mật

- Không commit tệp `.env`, `.env.*` chứa khóa thật, chứng chỉ (`*.pem`, `*.key`, `*.jks`, `*.keystore`) hoặc dữ liệu cơ sở dữ liệu (`*.db`, `*.sqlite`) lên Git.
- Khi triển khai production qua `docker-compose.prod.yml`, sao chép `.env.production.example` thành `.env.production` và thay toàn bộ mật khẩu/khóa bí mật mặc định trước khi khởi chạy.
