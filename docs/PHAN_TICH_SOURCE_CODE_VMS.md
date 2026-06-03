# Phân tích chuyên sâu source code hệ thống VMS

Ngày phân tích: 03/06/2026  
Workspace: `/Users/tuananh/Library/Mobile Documents/com~apple~CloudDocs/Downloads - Icloud/vms`

## 1. Tóm tắt nhanh

Đây là hệ thống VMS/AIS phục vụ giám sát tàu, báo hiệu hàng hải AtoN, hải đồ ENC/S-57, vùng cảnh báo, thông báo realtime và quản trị người dùng/kết nối. Kiến trúc không phải một ứng dụng đơn lẻ, mà là một chuỗi xử lý dữ liệu AIS từ nguồn TCP thô đến bản đồ realtime:

1. `ais-message-raw`: container Python kết nối TCP đến nguồn AIS, lọc câu `!AIVDM`/`!AIVDO`, đóng gói JSON và đẩy vào RabbitMQ.
2. `adapter/adapter`: Spring Boot consumer đọc RabbitMQ, decode AIS bằng thư viện `ais-lib`, cập nhật PostgreSQL/Redis và gửi WebSocket.
3. `vms-backend`: Spring Boot API chính cho frontend, quản lý xác thực, tàu, AtoN, cảnh báo, hải đồ, kết nối, notification.
4. `VMS_React`: React app, màn hình trung tâm là bản đồ OpenLayers; dữ liệu realtime đi qua WebSocket, dữ liệu nền và thao tác quản trị đi qua REST API.

Quy mô đọc nhanh:

| Phần | Công nghệ | Vai trò | Số file chính |
|---|---|---:|---:|
| `VMS_React` | React 18, Redux Saga, React Query, OpenLayers, Ant Design | UI bản đồ và dialog nghiệp vụ | 257 file JS/JSX |
| `vms-backend` | Spring Boot 2.6.8, JPA, Redis, PostgreSQL/PostGIS, Feign, Docker Java | API nghiệp vụ và orchestration | 217 file Java |
| `adapter/adapter` | Spring Boot 2.7.5, RabbitMQ, Redis, JPA, AIS lib, WebSocket client | Decode và phân phối AIS realtime | 46 file Java |
| `ais-message-raw` | Python 3.12, pika, socket | Thu raw AIS từ TCP vào RabbitMQ | 1 file chính |

## 2. Bức tranh kiến trúc tổng thể

```mermaid
flowchart LR
    AIS["Nguồn AIS TCP<br/>!AIVDM / !AIVDO"] --> Raw["ais-message-raw<br/>Python socket client"]
    Raw -->|JSON base64| Rabbit["RabbitMQ<br/>ais.raw.exchange<br/>ais.raw.queue.key"]
    Rabbit --> Adapter["adapter Spring Boot<br/>@RabbitListener"]
    Adapter --> Decode["AIS decode<br/>AisMessage1/2/3/5/6/8/18/19/21/24"]
    Decode --> Redis["Redis<br/>tọa độ realtime<br/>connection-%s, position-%s, ship-info-%s"]
    Decode --> DB[("PostgreSQL + PostGIS<br/>ship_info, ship_position,<br/>aton_info, ais_warning...")]
    Decode --> WS["WebSocket server<br/>WEB_SOCKET_URL"]
    Backend["vms-backend<br/>REST API + Docker control"] --> Redis
    Backend --> DB
    Backend --> Docker["Docker Engine<br/>chạy/dừng ais-message-raw"]
    Backend --> MapServer["Map/S57 service<br/>/uploads57/"]
    Backend --> WS
    React["VMS_React<br/>OpenLayers map"] -->|REST axios| Backend
    React -->|WebSocket /ws| WS
```

Cách hiểu ngắn gọn: `adapter` là trái tim realtime, `backend` là não nghiệp vụ/API, `frontend` là bàn điều khiển bản đồ, còn `ais-message-raw` là đầu thu tín hiệu.

## 3. Cấu trúc thư mục quan trọng

```mermaid
mindmap
  root((vms))
    VMS_React
      src/pages/BanDo
        "Bản đồ OpenLayers"
        "Hook realtime"
        "Mô phỏng hành trình"
      src/store
        "Redux reducers"
        "Redux sagas"
      src/pages/Ship
      src/pages/AtoN
      src/pages/CongCu
      src/pages/HeThong
    vms-backend
      controller
      service/impl
      repository
      entity
      jwt
      websocket
    adapter
      adapter
        "Rabbit consumer"
        "MessageServiceImpl"
        "AisWarningServiceImpl"
      ais-lib-messages
      ais-lib-communication
    ais-message-raw
      main.py
```

## 4. Frontend React: bản đồ là trung tâm

Entry point:

| File | Vai trò |
|---|---|
| `VMS_React/src/index.js` | Khởi tạo React, Redux store, React Query, AuthProvider, MarkIconProvider, Zoom providers, i18n, Sentry |
| `VMS_React/src/App.js` | Mount route chính và các dialog nghiệp vụ toàn cục |
| `VMS_React/src/Routes/allRoutes.js` | Route bảo vệ chính `/` trỏ vào `BanDo`; các route public là login/logout/register |
| `VMS_React/src/pages/BanDo/index.js` | Màn hình bản đồ chính: OpenLayers, layer tàu, AtoN, hải đồ WMS, vẽ vùng cảnh báo, mô phỏng lịch sử |

### 4.1 Sơ đồ render và state frontend

```mermaid
flowchart TD
    Index["index.js"] --> Store["configureStore + rootSaga"]
    Index --> Providers["AuthProvider<br/>MarkIconProvider<br/>ZoomFeatureProvider<br/>ZoomPositionProvider<br/>LocaleProvider"]
    Providers --> App["App.js"]
    App --> Routes["Routes/index.js"]
    Routes --> Auth["AuthProtected"]
    Auth --> Layout["VerticalLayout"]
    Layout --> Map["BanDo/index.js"]
    App --> Dialogs["Dialog toàn cục<br/>Tàu, AtoN, hải đồ, cảnh báo,<br/>kết nối AIS, user/group"]
    Store --> Reducers["reducers.js<br/>Layout, MapDraw, Ship, ENC,<br/>ShipHistory, AtoN, Weather..."]
    Store --> Sagas["sagas.js<br/>fork các saga nghiệp vụ"]
```

### 4.2 Bản đồ OpenLayers

`BanDo/index.js` tạo:

| Layer | Nguồn | Ý nghĩa |
|---|---|---|
| `raster` | OpenStreetMap | Nền bản đồ mặc định |
| `vector` | `useMapFeature` | Tàu/AtoN realtime và dữ liệu viewport |
| `drawVector2` | `useDraw2` | Vùng cảnh báo, điểm tự tạo |
| `simulationLayer` | `useJourneySimulation` | Tàu chạy lại theo lịch sử hành trình |
| `timelineLayer` | `useJourneySimulation` | Điểm/lộ trình lịch sử |
| `ImageWMS` | `ENC.layers` từ backend | Hải đồ S-57/MapServer |

Luồng bản đồ:

```mermaid
sequenceDiagram
    participant User as Người dùng
    participant Map as BanDo OpenLayers
    participant WS as useMapFeature WebSocket
    participant API as Backend REST API
    participant Store as Redux Store

    User->>Map: Mở trang /
    Map->>Store: queryInitEncDataApi()
    Store->>API: GET /api/ais/file/get
    API-->>Store: Danh sách layer hải đồ
    Store-->>Map: ENC.layers
    Map->>Map: Tạo ImageWMS layer
    WS->>WS: Kết nối ws://.../ws
    WS->>WS: Gửi INIT + accessToken
    WS-->>Map: ship_forward / aton_forward / warning_forward
    Map->>Map: Cập nhật Feature trong vector layer mỗi 1s
    User->>Map: Pan/zoom bản đồ
    Map->>API: POST /api/ais/ship/position theo viewport
    Map->>API: POST /api/ais/aton/position theo viewport
    API-->>Map: Dữ liệu hiện tại trong vùng nhìn
```

Điểm tinh tế: realtime WebSocket chỉ giữ message nằm trong viewport hiện tại, còn khi `moveend`, frontend gọi API để nạp lại dữ liệu theo khung nhìn. Cách này giảm số feature phải render.

### 4.3 Redux modules

```mermaid
flowchart LR
    UI["Dialog / Map / Menu"] --> Actions["Redux actions"]
    Actions --> Sagas["Redux Saga"]
    Sagas --> Axios["axios REST API"]
    Axios --> Backend["vms-backend"]
    Backend --> Axios
    Axios --> Sagas
    Sagas --> Reducers["Reducers"]
    Reducers --> UI
```

Các slice chính:

| Slice | Vai trò |
|---|---|
| `MapDraw`, `MapDraw2` | Vùng cảnh báo polygon/circle và điểm tín hiệu trên bản đồ |
| `Ship` | Nhóm tàu |
| `ShipHistory` | Tra cứu lịch sử, mô phỏng hành trình, export |
| `AtoN` | Tra cứu báo hiệu, nhóm báo hiệu, thiết lập cảnh báo AtoN |
| `ENC` | Quản lý layer hải đồ |
| `Weather` | Thông tin khí tượng hải văn từ AIS weather |
| `Connection` | Quản lý kết nối AIS |
| `Notification` | Thông báo cảnh báo |
| `UserManager`, `UserGroup` | Quản trị người dùng/nhóm/quyền |
| `UserConfig` | Cài đặt hiển thị của người dùng |

## 5. Backend API: lớp nghiệp vụ chính

`vms-backend` dùng:

| Thành phần | File tiêu biểu | Vai trò |
|---|---|---|
| App entry | `BackendApplication.java` | Spring Boot, JPA auditing, Feign, scheduling, timezone GMT+7 |
| Config | `application.properties` | DB, Redis, RabbitMQ, map server, WebSocket URL qua env |
| Auth | `AuthenticationController`, `JWTAuthenticalServiceImpl` | Login, JWT bearer token |
| REST controllers | 9 controller | Khoảng 90 endpoint |
| Service layer | `service/impl/*` | Luật nghiệp vụ |
| Repository | 35 repository | JPA + query tùy chỉnh |
| Entity | 29 entity | Mapping bảng PostgreSQL/PostGIS |

### 5.1 Nhóm endpoint theo nghiệp vụ

| Controller | Nhóm endpoint | Ý nghĩa |
|---|---|---|
| `AuthenticationController` | `/api/token` | Đăng nhập, trả access token |
| `ShipController` | `/api/ais/ship/*` | Tìm tàu, vị trí hiện tại, lịch sử, nhóm tàu, export |
| `AtoNController` | `/api/ais/aton/*`, `/api/ais/weather/get` | Báo hiệu hàng hải, nhóm AtoN, thiết lập cảnh báo, weather |
| `WarningController` | `/api/ais/ais-warning/*`, `/api/ais/ais-point/*` | Vùng cảnh báo polygon, điểm tự tạo, lịch sử cảnh báo |
| `FileController` | `/api/ais/file/*` | Upload/assign/view hải đồ S-57 |
| `ConnectionController` | `/api/ais/connection/*` | Thêm/xóa/chạy/dừng kết nối AIS |
| `NotificationController` | `/api/ais/notification/*` | Tìm, đọc, đánh dấu thông báo |
| `UserController` | `/users/*`, `/group/*`, `/api/v1/groups` | Quản trị người dùng, nhóm, quyền |
| `UserSettingsController` | `/api/ais/user-settings/*` | Cài đặt cá nhân, đổi mật khẩu |

### 5.2 Auth flow

```mermaid
sequenceDiagram
    participant UI as Login.js
    participant Auth as AuthProvider/useAuth
    participant API as /api/token
    participant JWT as JWTAuthenticalService
    participant DB as auth_user

    UI->>Auth: login(username, password)
    Auth->>API: POST /api/token
    API->>DB: findByUsername
    API->>API: MD5(password) so với DB
    API->>JWT: generateToken(userId)
    JWT->>DB: findAllConnection(userId)
    JWT-->>API: JWT có claim connection + sub
    API-->>Auth: access + refreshToken
    Auth->>Auth: Lưu localStorage authUser
    Auth-->>UI: Redirect /
```

Ghi chú bảo mật đáng chú ý:

- Password đang hash MD5 trong `AuthenticationServiceImpl`.
- Secret JWT hard-code là `vms@2024` trong `JWTAuthenticalServiceImpl`.
- `refreshToken` hiện được set bằng đúng access token; frontend có hàm refresh nhưng endpoint `/api/token/refresh/` không thấy trong backend Java.

## 6. Luồng realtime AIS end-to-end

Đây là luồng quan trọng nhất của hệ thống.

```mermaid
sequenceDiagram
    participant Source as AIS TCP Source
    participant Raw as ais-message-raw/main.py
    participant MQ as RabbitMQ
    participant Consumer as MessageConsumer
    participant Decoder as MessageServiceImpl
    participant Redis as Redis
    participant DB as PostgreSQL/PostGIS
    participant Warn as AisWarningServiceImpl
    participant WS as WebSocket server
    participant FE as VMS_React/useMapFeature

    Source-->>Raw: NMEA line !AIVDM / !AIVDO
    Raw->>Raw: Lọc message hợp lệ, base64 line
    Raw->>MQ: publish JSON vào ais.raw.exchange / ais.raw.queue.key
    MQ-->>Consumer: @RabbitListener(ais.raw.queue.key)
    Consumer->>Decoder: processMessage(RawMessageDto)
    Decoder->>Decoder: Vdm.parse + AisMessage.getInstance
    alt Ship position 1/2/3/18/19
        Decoder->>DB: Lưu ship_position
        Decoder->>Redis: GEOADD connection-{id}, SET position-{mmsi}
        Decoder->>Warn: checkPositionShip()
    else Ship info 5/24
        Decoder->>DB: Upsert ship_info
        Decoder->>Redis: SET ship-info-{mmsi}
    else AtoN 6/21
        Decoder->>DB: Upsert aton_info / aton_position
        Decoder->>Warn: checkAtonSettings_*
    else Weather 8
        Decoder->>DB: Upsert ais_weather
    end
    Decoder->>WS: send channel ship_forward / aton_forward / weather_forward
    Warn->>DB: Tạo ais_warning_notification / ais_warning_follow
    Warn->>WS: send warning_forward
    WS-->>FE: Message realtime
    FE->>FE: Render OpenLayers Feature
```

### 6.1 Các loại AIS message đã xử lý

| AIS message | Code xử lý | Ý nghĩa |
|---:|---|---|
| 1, 2, 3 | `message123` | Vị trí tàu class A |
| 5 | `message5` | Thông tin tĩnh/voyage tàu class A |
| 6 | `message6` | Binary addressed, dùng cho AtoN vendor/application |
| 8 | `message8` | Binary broadcast, weather/met-hydro |
| 18, 19 | `message1819` | Vị trí tàu class B |
| 21 | `message21` | Aids-to-Navigation report |
| 24 | `shipInfoTask` | Static data class B |

### 6.2 Redis trong realtime

Adapter dùng các key:

| Key | Nội dung |
|---|---|
| `connection-{connectionId}` | GEO set lưu MMSI theo lon/lat, phục vụ truy vấn viewport |
| `position-{mmsi}` | JSON vị trí hiện tại của tàu |
| `ship-info-{mmsi}` | JSON thông tin tĩnh tàu |
| `aton-info-{mmsi}` | JSON thông tin AtoN cache theo lịch |

Backend `Constants.java` có khai báo `v2-connection-%s`, `v2-position-%s`, `v2-ship-info-%s`, nhưng nhiều logic thực tế vẫn gọi qua constant này. Khi thay đổi key Redis cần kiểm tra kỹ cả backend và adapter, vì lệch prefix sẽ làm API viewport không thấy tàu realtime.

## 7. Quản lý kết nối AIS và container

`ConnectionServiceImpl` là điểm điều phối container thu raw AIS.

```mermaid
flowchart TD
    Admin["Admin trên UI"] --> ConnUI["QuanLyKetNoiAisDialog"]
    ConnUI --> Run["GET /api/ais/connection/run?address&port"]
    Run --> Backend["ConnectionServiceImpl.runConnection"]
    Backend --> Docker["Docker Java Client"]
    Docker --> Container["Container ais-message-raw:v5<br/>name ais-message-{id}"]
    Backend --> Env["ENV:<br/>SERVER_HOST, SERVER_PORT, SERVER_ID,<br/>RABBITMQ_HOST, RABBITMQ_QUEUE"]
    Container --> AIS["Kết nối TCP AIS"]
    Container --> Rabbit["Publish RabbitMQ"]
    ConnUI --> Stop["GET /api/ais/connection/stop?address&port"]
    Stop --> BackendStop["stopContainer + removeContainer"]
```

Luật chính:

- Chỉ admin được thêm/xóa/chạy/dừng kết nối.
- Khi chạy, backend tạo container từ image `ais-message-raw:v5`.
- Container được đặt restart policy `alwaysRestart`.
- Backend connect container vào Docker network `vmsnorthdeploy_default`.
- Tối đa 200 connection đang RUNNING.

## 8. Hải đồ ENC/S-57

Luồng upload hải đồ:

```mermaid
sequenceDiagram
    participant UI as QuanLyHaiDoDialog
    participant API as FileController
    participant FS as /tmp/MAP_FILE
    participant S57 as Map/S57 service
    participant DB as ais_file / ais_file_detail
    participant WS as WebSocket
    participant Map as BanDo ImageWMS

    UI->>API: POST /api/ais/file/upload multipart
    API->>FS: Lưu file vào /tmp/MAP_FILE/AIS_x/ENC_ROOT
    API->>DB: Tạo ais_file status=2
    API->>S57: POST http://s57:8080/uploads57/
    S57-->>API: Xử lý map file
    S57->>API: POST /api/ais/file/upload/done
    API->>DB: Cập nhật path_out, status active
    API->>WS: channel notification
    WS-->>UI: Báo xử lý ENC thành công
    Map->>API: GET /api/ais/file/get
    API-->>Map: path_out dạng MapServer WMS
    Map->>Map: Tạo ImageWMS layer
```

Điểm cốt lõi: người dùng không nhận trực tiếp file S-57, mà nhận `path_out` dạng URL MapServer, sau đó frontend tạo `ImageWMS` layer với `LAYERS=SeaChart_DAY_BRIGHT`.

## 9. Vùng cảnh báo và notification

Vùng cảnh báo lưu trong PostGIS:

| Bảng | Nội dung |
|---|---|
| `ais_warning` | Vùng cảnh báo, có cột `geom geometry(Polygon)` |
| `ais_warning_detail` | Các điểm cấu thành polygon/circle |
| `ais_point` | Điểm tự tạo trên bản đồ |
| `ais_warning_follow` | Theo dõi tàu vào/ra vùng cảnh báo |
| `ais_warning_notification` | Notification chưa đọc/đã đọc |

Luồng tạo vùng cảnh báo:

```mermaid
flowchart TD
    Draw["Người dùng vẽ polygon/điểm trên bản đồ"] --> Draw2["useDraw2 + MapDraw2 Saga"]
    Draw2 --> API["POST /api/ais/ais-warning/upsert<br/>hoặc /api/ais/ais-point/add"]
    API --> Service["WarningServiceImpl"]
    Service --> Details["Lưu ais_warning_detail"]
    Details --> Polygon["Tạo JTS Polygon từ list tọa độ"]
    Polygon --> DB[("ais_warning.geom")]
    DB --> FE["FETCH_ALL_GEOMETRY nạp lại layer cảnh báo"]
```

Luồng phát hiện tàu vào vùng:

```mermaid
flowchart LR
    Position["Vị trí tàu mới từ AIS"] --> Check["AisWarningServiceImpl.checkPositionShip"]
    Check --> Spatial["AisWarningRepository.findAllPoint(point)<br/>PostGIS contains/intersects"]
    Spatial --> Noti["Tạo ais_warning_notification"]
    Spatial --> Follow["Tạo ais_warning_follow time_in"]
    Noti --> WS["WebSocket warning_forward"]
    WS --> UI["Âm báo + toast + tăng số notification"]
```

Có scheduled job `WarningServiceImpl.updateFollowShip` chạy mỗi 500.000 ms để xác định thời điểm tàu ra khỏi vùng cảnh báo và cập nhật `time_out`.

## 10. Tàu: realtime, tìm kiếm, lịch sử, mô phỏng

### 10.1 Dữ liệu hiện tại

- Adapter lưu `ship_position` và Redis khi nhận AIS message 1/2/3/18/19.
- Frontend nhận realtime qua WebSocket.
- Khi pan/zoom, frontend gọi `POST /api/ais/ship/position` với viewport.
- Backend lấy connection được phép của user, query Redis GEO theo bounding box rồi đọc `position-{mmsi}`.

```mermaid
flowchart LR
    Viewport["Viewport EPSG:4326<br/>top/bottom lat/lon"] --> API["POST /api/ais/ship/position"]
    API --> Conn["connectionService.getConnections(userId)"]
    Conn --> RedisGeo["Redis GEOSEARCH connection-{id}"]
    RedisGeo --> RedisPos["GET position-{mmsi}"]
    RedisPos --> DTO["ShipPositionCurrentDto"]
    DTO --> UI["OpenLayers Feature"]
```

### 10.2 Lịch sử hành trình

Backend lấy đồng thời:

- `ship_position`: dữ liệu nóng trong ngày/gần hiện tại.
- `ship_position_history`: dữ liệu đã backup.

Scheduled backup trong `ShipServiceImpl.backupShipPosition` chạy lúc `00:30` mỗi ngày:

```mermaid
flowchart TD
    Cron["00:30 hằng ngày"] --> Read["Đọc ship_position trước đầu ngày"]
    Read --> Dedup["Bỏ điểm trùng liên tiếp theo MMSI"]
    Dedup --> History["Ghi ship_position_history<br/>kèm geo_point + backup_at"]
    History --> Delete["Xóa batch ship_position đã backup"]
    Delete --> Avail["Ghi ship_position_avail theo MMSI/ngày"]
    Avail --> CleanAton["Xóa aton_position theo ngày"]
```

Frontend `useJourneySimulation` nội suy vị trí giữa hai điểm:

- `calculateShipPosition` nội suy lon/lat, speed và course.
- OpenLayers `postrender` vẽ tàu chuyển động.
- Có điều khiển tốc độ, play/pause, reverse, timeline.

## 11. AtoN và weather

AtoN có hai loại dữ liệu:

1. Thông tin vị trí/tĩnh từ AIS message 21.
2. Thông tin trạng thái/điện áp/đèn từ binary message 6 hoặc message 8 tùy DAC/FI.

```mermaid
flowchart TD
    AIS6["AIS Message 6"] --> Decode6["message6"]
    AIS21["AIS Message 21"] --> Decode21["message21"]
    AIS8["AIS Message 8"] --> Decode8["message8"]
    Decode6 --> AtonStatus["Aton trạng thái<br/>battery, current, light, analogue"]
    Decode21 --> AtonPosition["Aton vị trí/tên/virtual/off_position"]
    Decode8 --> Weather["ais_weather"]
    AtonStatus --> Settings["checkAtonSettings_*"]
    AtonPosition --> Settings
    Settings --> Notification["Notification nếu vượt ngưỡng"]
    AtonStatus --> DB["aton_info / aton_position"]
    AtonPosition --> DB
    Weather --> DB
```

Thiết lập cảnh báo AtoN trong `aton_settings` gồm:

| Nhóm | Trường tiêu biểu |
|---|---|
| Đèn | `light_status`, `light_on`, `light_off` |
| Điện áp/analog | `analogue_min/max`, `analogue_ext1_min/max`, `analogue_ext2_min/max` |
| Pin/dòng | `battery_min/max`, `analogue_current_min/max` |
| Vị trí | `lat`, `lon`, `radius`, `position_status` |

## 12. Mô hình dữ liệu mức cao

```mermaid
erDiagram
    auth_user ||--o{ auth_user_group : belongs
    auth_group ||--o{ auth_user_group : contains
    auth_group ||--o{ auth_group_permission : grants
    auth_permission ||--o{ auth_group_permission : assigned

    auth_user ||--o{ ais_connection_detail : can_view
    ais_connection ||--o{ ais_connection_detail : assigned

    ship_info ||--o{ ship_group_detail : grouped
    ship_group ||--o{ ship_group_detail : contains
    ship_info ||--o{ ship_position : emits
    ship_info ||--o{ ship_position_history : archived

    aton_info ||--o{ aton_group_detail : grouped
    aton_group ||--o{ aton_group_detail : contains
    aton_info ||--o{ aton_position : emits
    aton_info ||--o{ aton_settings : monitored

    auth_user ||--o{ ais_warning : owns
    ais_warning ||--o{ ais_warning_detail : has_points
    ais_warning ||--o{ ais_warning_follow : tracks
    ais_warning ||--o{ ais_warning_notification : notifies

    ais_file ||--o{ ais_file_detail : assigned_to_user
    auth_user ||--o{ ais_file_detail : sees
```

Các bảng trung tâm:

| Nhóm | Bảng |
|---|---|
| Auth/quyền | `auth_user`, `auth_group`, `auth_user_group`, `auth_permission`, `auth_group_permission` |
| Kết nối | `ais_connection`, `ais_connection_detail`, `ship_connection`, `aton_connection` |
| Tàu | `ship_info`, `ship_position`, `ship_position_history`, `ship_position_avail`, `ship_group`, `ship_group_detail` |
| AtoN/weather | `aton_info`, `aton_position`, `aton_settings`, `aton_group`, `aton_group_detail`, `ais_weather` |
| Cảnh báo | `ais_warning`, `ais_warning_detail`, `ais_warning_follow`, `ais_warning_notification`, `ais_point` |
| Hải đồ | `ais_file`, `ais_file_detail` |
| Cài đặt | `user_settings` |

## 13. Deployment/config

### 13.1 Frontend

`VMS_React/Dockerfile`:

- Build bằng `node:18`.
- `npm install --legacy-peer-deps`.
- `npm run build`.
- Serve bằng `nginx:stable-alpine`.

`VMS_React/src/config.js` đang hard-code:

| Config | Giá trị |
|---|---|
| `API_URL` | `http://113.160.97.28:8001` |
| `API_URL_WS` | `ws://113.160.97.28:8005` |
| `WMS_URL` | `http://113.160.97.28:8004` |

### 13.2 Backend

`vms-backend/application.properties` lấy các biến môi trường:

| Env | Dùng cho |
|---|---|
| `DB_URL`, `DB_USERNAME`, `DB_PASSWORD` | PostgreSQL/PostGIS |
| `REDIS_HOST`, `REDIS_PORT`, `REDIS_PASSWORD`, `REDIS_DATABASE` | Redis |
| `RABBIT_HOST`, `RABBIT_PORT`, `RABBIT_USERNAME`, `RABBIT_PASSWORD` | RabbitMQ |
| `MAP_SERVER` | Feign client map server |
| `WEB_SOCKET_URL` | WebSocket server |

### 13.3 Adapter

`adapter/adapter/application.properties` tương tự backend, thêm:

| Env | Dùng cho |
|---|---|
| `AIS_QUEUE` | Queue RabbitMQ cấu hình, dù code consumer hiện hard-code `ais.raw.queue.key` |
| `WEB_SOCKET_URL` | WebSocket server nhận message forward |

## 14. Những điểm mạnh của thiết kế

1. Tách luồng realtime khỏi API nghiệp vụ: adapter xử lý stream AIS, backend xử lý REST.
2. Redis GEO phù hợp truy vấn viewport trên bản đồ, giảm tải PostgreSQL khi render realtime.
3. PostGIS được dùng đúng chỗ cho vùng cảnh báo polygon và kiểm tra điểm nằm trong vùng.
4. Frontend tối ưu render bằng cách giữ feature trong ref và cập nhật layer định kỳ, tránh re-render React liên tục.
5. Có backup lịch sử hằng ngày để tách bảng nóng `ship_position` khỏi bảng lịch sử `ship_position_history`.
6. Docker orchestration cho từng kết nối AIS giúp bật/tắt nguồn AIS linh hoạt theo connection.

## 15. Rủi ro và điểm cần chú ý khi bảo trì

| Mức | Khu vực | Rủi ro |
|---|---|---|
| Cao | Auth | MD5 password và JWT secret hard-code không phù hợp production lâu dài |
| Cao | Token refresh | Frontend gọi `/api/token/refresh/`, backend Java không có endpoint tương ứng |
| Cao | Redis key | Backend có constant `v2-*`, adapter dùng `connection-*`, `position-*`; cần thống nhất trước khi đổi |
| Cao | Docker network | `vmsnorthdeploy_default` hard-code trong `ConnectionServiceImpl` |
| Trung bình | Frontend config | API/WS/WMS hard-code IP trong `config.js`, khó deploy đa môi trường |
| Trung bình | Adapter queue | `AIS_QUEUE` có trong config nhưng consumer hard-code `ais.raw.queue.key` |
| Trung bình | AtoN distance | `Geometry.distance` trên SRID 4326 trả khoảng cách theo độ, không phải mét; nhưng message lại ghi `distance_meters` |
| Trung bình | Error handling | Nhiều chỗ ném chung `ErrorCode.E000`, khó debug từ UI |
| Trung bình | Warning detail delete | Một số method có vẻ chưa inactive/delete thực sự hoặc dùng nhầm param annotation |
| Thấp | README | README của `adapter` còn template, chưa phản ánh hệ thống thực |

## 16. Cách đọc code nhanh cho người mới

Nếu cần hiểu trong 1-2 giờ, nên đọc theo thứ tự này:

1. `VMS_React/src/pages/BanDo/index.js`: hiểu bản đồ và các layer.
2. `VMS_React/src/helpers/hooks/useMapFeature.js`: hiểu realtime WebSocket trên frontend.
3. `ais-message-raw/main.py`: hiểu raw AIS đi vào RabbitMQ.
4. `adapter/adapter/src/main/java/com/vms/ais/adapter/service/rabbitmq/MessageConsumer.java`: hiểu RabbitMQ consumer.
5. `adapter/adapter/src/main/java/com/vms/ais/adapter/service/impl/MessageServiceImpl.java`: hiểu decode AIS và ghi Redis/DB/WS.
6. `vms-backend/src/main/java/com/vms/backend/service/impl/ShipServiceImpl.java`: hiểu vị trí tàu, lịch sử, export, backup.
7. `vms-backend/src/main/java/com/vms/backend/service/impl/WarningServiceImpl.java`: hiểu vùng cảnh báo.
8. `vms-backend/src/main/java/com/vms/backend/service/impl/ConnectionServiceImpl.java`: hiểu bật/tắt nguồn AIS.
9. `vms-backend/src/main/java/com/vms/backend/service/impl/FileServiceImpl.java`: hiểu hải đồ.
10. `vms-backend/src/main/java/com/vms/backend/jwt/JWTAuthenticalServiceImpl.java`: hiểu auth và quyền theo connection.

## 17. Tóm tắt bằng một câu

Hệ thống này là một pipeline giám sát hàng hải realtime: thu AIS thô bằng container Python, decode bằng adapter Java, lưu trạng thái nóng trong Redis và lịch sử trong PostgreSQL/PostGIS, rồi đẩy lên bản đồ React/OpenLayers qua WebSocket và REST API để người vận hành theo dõi tàu, AtoN, hải đồ và cảnh báo.
