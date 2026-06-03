# AIS message: nguyên lý, cấu trúc, chuẩn kết nối và flow xử lý chi tiết

Ngày viết: 03/06/2026  
Ngữ cảnh áp dụng: hệ thống VMS trong workspace này, gồm `ais-message-raw`, `adapter`, `vms-backend`, `VMS_React`.

## 1. Tóm tắt điều quan trọng nhất

AIS, viết đầy đủ là Automatic Identification System, là hệ thống nhận dạng tự động dùng sóng VHF để các tàu, trạm bờ, AtoN và một số thiết bị hàng hải phát thông tin nhận dạng, vị trí, trạng thái và dữ liệu an toàn. Chuẩn kỹ thuật radio/message của AIS nằm trong họ khuyến nghị ITU-R M.1371. Tính đến ngày 03/06/2026, bản ITU hiện hành đã là `ITU-R M.1371-6 (02/2026)`.

Trong phần mềm, dữ liệu AIS thường không đi vào dưới dạng sóng VHF thô, mà dưới dạng câu IEC 61162-1/NMEA 0183 kiểu `!AIVDM` hoặc `!AIVDO`. Một câu AIS điển hình:

```text
!AIVDM,1,1,,B,177KQJ5000G?tO`K>RA1wUbN0TKH,0*5C
```

Để hiểu một message AIS, cần tách 4 lớp:

1. Lớp vô tuyến: AIS phát trên AIS1/AIS2 bằng TDMA.
2. Lớp câu giao tiếp: receiver/gateway xuất `AIVDM/AIVDO` qua serial/TCP/UDP.
3. Lớp payload 6-bit: trường payload trong câu NMEA là chuỗi ASCII mã hóa từng nhóm 6 bit.
4. Lớp message type: sau khi giải payload thành bitstream, đọc các trường bit theo ITU-R M.1371.

## 2. Chuẩn và khái niệm nền

```mermaid
flowchart TD
    ITU["ITU-R M.1371<br/>Định nghĩa AIS VHF data link,<br/>message type, trường bit, TDMA"] --> Air["Sóng VHF AIS<br/>AIS1 161.975 MHz<br/>AIS2 162.025 MHz"]
    IEC["IEC 61162-1 / NMEA 0183<br/>Định nghĩa câu AIVDM/AIVDO<br/>để thiết bị xuất AIS ra phần mềm"] --> Sentence["!AIVDM / !AIVDO"]
    Air --> Receiver["AIS receiver/transponder/gateway"]
    Receiver --> Sentence
    Sentence --> App["Phần mềm decode AIS<br/>adapter, backend, map UI"]
```

| Chuẩn/khái niệm | Trả lời câu hỏi nào? |
|---|---|
| ITU-R M.1371 | AIS phát gì trên VHF, message type nào có trường bit nào, dùng TDMA ra sao |
| IEC 61162-1 / NMEA 0183 | Thiết bị hàng hải xuất message ra cổng serial/TCP dưới dạng câu text như thế nào |
| AIVDM | Câu NMEA chứa AIS VHF Data-link Message nhận từ tàu/trạm khác |
| AIVDO | Câu NMEA chứa AIS own-vessel report, tức dữ liệu AIS của chính tàu mình |
| MMSI | Maritime Mobile Service Identity, định danh 9 chữ số của tàu/trạm/AtoN |
| DAC/FI | Designated Area Code / Function Identifier, dùng trong message nhị phân type 6/8 |

## 3. Nguyên lý truyền AIS trên VHF

AIS là hệ thống broadcast: thiết bị phát message định kỳ, các thiết bị trong vùng phủ nghe và decode. AIS không cần tạo kết nối phiên như TCP giữa hai tàu.

### 3.1 Kênh radio

| Kênh AIS | Tần số | Ghi chú |
|---|---:|---|
| AIS Channel A, AIS1, 87B | 161.975 MHz | Một trong hai kênh AIS chính |
| AIS Channel B, AIS2, 88B | 162.025 MHz | Kênh AIS chính còn lại |

### 3.2 TDMA

AIS dùng TDMA, tức chia thời gian thành các slot để nhiều trạm cùng dùng chung kênh VHF. Các biến thể chính:

| Cơ chế | Dùng bởi | Ý nghĩa |
|---|---|---|
| SOTDMA | Class A, một số Class B SO | Self-Organized TDMA, tự đặt lịch slot dựa trên thông tin các trạm khác |
| CSTDMA | Class B CS | Carrier Sense TDMA, nghe kênh trước khi phát |
| Assigned mode | Trạm bờ điều phối | Thiết bị phát theo lịch được chỉ định |
| Polled mode | Khi được hỏi | Thiết bị trả lời theo yêu cầu |

```mermaid
sequenceDiagram
    participant GPS as GNSS/GPS time
    participant AIS as AIS transponder
    participant VHF as VHF data link
    participant RX as Receiver khác

    GPS-->>AIS: Đồng bộ thời gian
    AIS->>AIS: Chọn slot TDMA
    AIS->>VHF: Phát AIS message trên AIS1/AIS2
    RX-->>VHF: Nghe cùng kênh
    VHF-->>RX: Nhận bitstream AIS
    RX->>RX: Kiểm tra, decode, xuất AIVDM
```

### 3.3 Dữ liệu AIS phát theo nhịp nào?

Theo ITU-R M.1371, dữ liệu tĩnh và voyage thường phát thưa hơn dữ liệu động. Ví dụ:

| Nhóm dữ liệu | Ví dụ | Nhịp thường gặp |
|---|---|---|
| Dynamic | vị trí, tốc độ, hướng, trạng thái hành trình | vài giây đến vài phút tùy tốc độ/trạng thái |
| Static | MMSI, IMO, tên tàu, callsign, kích thước | khoảng 6 phút, khi được hỏi hoặc khi đổi |
| Voyage | mớn nước, điểm đến, ETA | khoảng 6 phút, khi được hỏi hoặc khi đổi |
| AtoN | vị trí/trạng thái báo hiệu | thường vài phút, tùy cấu hình |

Hệ quả khi xử lý phần mềm: không thể kỳ vọng message type 5 chứa tên tàu sẽ đến cùng lúc với message type 1/2/3 chứa vị trí. Vì vậy hệ thống phải ghép trạng thái từ nhiều message khác nhau theo MMSI.

## 4. Chuẩn kết nối phần mềm: từ AIS receiver đến ứng dụng

Trong thực tế triển khai, phần mềm thường nhận AIS qua một trong các dạng sau:

```mermaid
flowchart LR
    Device["AIS receiver/transponder"] --> Serial["Serial RS-422/RS-232<br/>IEC 61162-1 / NMEA 0183"]
    Device --> TCP["TCP stream<br/>mỗi dòng một NMEA sentence"]
    Device --> UDP["UDP datagram<br/>thường mỗi packet một sentence"]
    Device --> File["Log/file replay<br/>dòng text AIVDM"]
    Serial --> App["Decoder"]
    TCP --> App
    UDP --> App
    File --> App
```

Trong source code hệ VMS này, đường đi là:

```mermaid
flowchart LR
    TCPSource["Nguồn AIS TCP<br/>host:port"] --> Raw["ais-message-raw/main.py"]
    Raw -->|JSON có data base64| Rabbit["RabbitMQ<br/>ais.raw.exchange<br/>ais.raw.queue.key"]
    Rabbit --> Adapter["adapter MessageConsumer"]
    Adapter --> Decode["MessageServiceImpl<br/>Vdm.parse + AisMessage.getInstance"]
    Decode --> Redis["Redis realtime"]
    Decode --> DB["PostgreSQL/PostGIS"]
    Decode --> WS["WebSocket forward"]
    WS --> React["VMS_React map"]
```

Điểm cần nhớ: TCP trong hệ này không phải “chuẩn AIS gốc”, mà là cách gateway/nguồn dữ liệu đưa các câu NMEA AIS vào hệ thống. Chuẩn AIS gốc vẫn là VHF data link theo ITU-R M.1371.

## 5. Cấu trúc câu AIVDM/AIVDO

Mẫu tổng quát:

```text
!AIVDM,total,number,seq,channel,payload,fill*checksum
```

Ví dụ:

```text
!AIVDM,1,1,,B,177KQJ5000G?tO`K>RA1wUbN0TKH,0*5C
```

| Vị trí | Trường | Ví dụ | Ý nghĩa |
|---:|---|---|---|
| 0 | `!AIVDM` | `!AIVDM` | Talker + sentence formatter. `VDM` là received AIS VHF Data-link Message |
| 1 | `total` | `1` | Tổng số fragment của message |
| 2 | `number` | `1` | Số thứ tự fragment hiện tại, bắt đầu từ 1 |
| 3 | `seq` | rỗng | Message ID để ghép multi-fragment; rỗng nếu chỉ 1 fragment |
| 4 | `channel` | `B` | Kênh AIS A/B, đôi khi gặp `1/2` tùy nguồn |
| 5 | `payload` | `177K...` | Payload AIS được mã hóa 6-bit ASCII |
| 6 | `fill` | `0` | Số bit padding cần bỏ ở cuối payload, từ 0 đến 5 |
| suffix | `checksum` | `*5C` | XOR checksum của phần giữa `!` và `*` |

### 5.1 AIVDM và AIVDO

| Sentence | Ý nghĩa |
|---|---|
| `AIVDM` | AIS message nhận từ nguồn khác: tàu khác, trạm bờ, AtoN |
| `AIVDO` | AIS own-vessel report: dữ liệu AIS của chính thiết bị/tàu đang xuất dữ liệu |

Với hệ VMS giám sát nhiều tàu, luồng chính thường là `AIVDM`.

### 5.2 Multi-fragment message

Một số message dài, đặc biệt type 5 hoặc message nhị phân, có thể bị chia thành nhiều câu:

```text
!AIVDM,2,1,3,B,55P5TL01VIaAL@7WKO@mBplU@<PDhh000000001S;AJ::4A80?4i@E53,0*3E
!AIVDM,2,2,3,B,1@0000000000000,2*55
```

Nguyên tắc ghép:

1. Dùng `total` để biết cần bao nhiêu câu.
2. Dùng `number` để sắp thứ tự.
3. Dùng `seq` để tránh ghép nhầm nếu các message xen kẽ.
4. Dùng `channel` để kiểm tra nhất quán.
5. Nối `payload` theo thứ tự.
6. Chỉ dùng `fill` của fragment cuối.

```mermaid
flowchart TD
    Line["Nhận 1 dòng AIVDM"] --> Checksum["Kiểm tra checksum"]
    Checksum --> Frag{"total > 1?"}
    Frag -- Không --> Payload["Dùng payload ngay"]
    Frag -- Có --> Buffer["Lưu vào buffer theo seq/channel"]
    Buffer --> Complete{"Đủ fragment?"}
    Complete -- Không --> Wait["Chờ fragment tiếp theo"]
    Complete -- Có --> Join["Nối payload theo number"]
    Join --> Payload
    Payload --> Decode["Decode 6-bit"]
```

## 6. Checksum NMEA

Checksum là XOR của toàn bộ byte nằm giữa ký tự bắt đầu `!` và dấu `*`, không tính `!`, không tính `*hh`.

Ví dụ với:

```text
!AIVDM,1,1,,B,177KQJ5000G?tO`K>RA1wUbN0TKH,0*5C
```

Phần đem tính XOR:

```text
AIVDM,1,1,,B,177KQJ5000G?tO`K>RA1wUbN0TKH,0
```

Pseudo-code:

```text
checksum = 0
for each byte in text_between_!_and_*:
    checksum = checksum XOR byte
compare hex(checksum) with suffix after *
```

Nếu checksum sai, decoder nên bỏ message hoặc đưa vào dead-letter/invalid queue để điều tra nguồn.

## 7. Payload 6-bit ASCII: cách giải mã

Trường payload không phải JSON, không phải base64, cũng không phải text tên tàu trực tiếp. Nó là “armored ASCII”: mỗi ký tự đại diện cho 6 bit.

Quy tắc de-armor phổ biến:

```text
v = ord(char) - 48
if v > 40:
    v = v - 8
bits = v dưới dạng 6 bit
```

Ví dụ ý tưởng:

```text
'1' -> ord('1') - 48 = 1  -> 000001
'7' -> 7                  -> 000111
'W' -> ord('W') - 48 = 39 -> 100111
'`' -> ord('`') - 48 = 48; 48 > 40 nên 48 - 8 = 40 -> 101000
```

Sau khi chuyển từng ký tự thành 6 bit:

1. Nối tất cả nhóm 6 bit thành bitstream.
2. Bỏ `fill` bit ở cuối.
3. Đọc bit field theo message type.

```mermaid
flowchart LR
    Payload["Payload ASCII<br/>177KQJ..."] --> Char["Từng ký tự"]
    Char --> Six["ord(c)-48<br/>nếu >40 trừ 8"]
    Six --> Bits["Chuỗi bit 6-bit"]
    Bits --> Fill["Bỏ fill bits cuối"]
    Fill --> Type["6 bit đầu = message type"]
    Type --> Fields["Đọc trường bit theo chuẩn"]
```

## 8. Khung bit chung của AIS payload

Hầu hết AIS message bắt đầu bằng 3 trường:

| Bit | Độ dài | Trường | Ý nghĩa |
|---:|---:|---|---|
| 0-5 | 6 | Message type | Loại message AIS |
| 6-7 | 2 | Repeat indicator | Số lần lặp lại qua repeater |
| 8-37 | 30 | MMSI | Định danh tàu/trạm/AtoN |

Sau bit 37, cấu trúc thay đổi theo `message type`.

```mermaid
flowchart TD
    Bitstream["AIS bitstream"] --> Header["Header chung<br/>type 6b, repeat 2b, MMSI 30b"]
    Header --> Type{"Message type"}
    Type --> T123["1/2/3<br/>Class A position"]
    Type --> T5["5<br/>Static & voyage"]
    Type --> T18["18<br/>Class B position"]
    Type --> T19["19<br/>Extended Class B"]
    Type --> T21["21<br/>AtoN report"]
    Type --> T6["6<br/>Binary addressed"]
    Type --> T8["8<br/>Binary broadcast"]
    Type --> Other["Khác<br/>4, 9, 12, 14, 24..."]
```

## 9. Các kiểu dữ liệu trong bit field

| Kiểu | Cách đọc | Ví dụ |
|---|---|---|
| Unsigned integer | Đọc nhị phân big-endian | MMSI, message type |
| Signed integer | Two's complement | longitude, latitude |
| Scaled number | Integer chia hệ số | SOG/10, COG/10, lon/600000 |
| Boolean | 0/1 | RAIM, position accuracy |
| Enum | Số ánh xạ bảng mã | navigation status, ship type |
| Six-bit text | Mỗi ký tự 6 bit theo bảng AIS text | tên tàu, destination |
| Spare/reserved | Bỏ qua hoặc giữ để debug | spare bits |

Quy tắc hay gặp:

| Trường | Raw | Giá trị thực |
|---|---:|---|
| Longitude | signed int 28 bit | `raw / 600000.0` độ |
| Latitude | signed int 27 bit | `raw / 600000.0` độ |
| SOG | unsigned int | `raw / 10.0` knot |
| COG | unsigned int | `raw / 10.0` độ |
| Heading | unsigned int | độ, `511` thường là không có dữ liệu |

## 10. Message type quan trọng

| Type | Tên | Dùng trong hệ VMS này | Nội dung chính |
|---:|---|---|---|
| 1 | Position Report Class A | Có | Vị trí tàu Class A, SOG, COG, heading |
| 2 | Position Report Class A Assigned | Có | Tương tự type 1, lịch phát assigned |
| 3 | Position Report Class A Response | Có | Tương tự type 1, trả lời interrogation |
| 5 | Static and Voyage Related Data | Có | IMO, callsign, tên tàu, loại tàu, kích thước, destination |
| 6 | Binary Addressed Message | Có | Message nhị phân gửi có đích; hệ này dùng cho AtoN/vendor |
| 8 | Binary Broadcast Message | Có | Broadcast nhị phân; hệ này dùng weather/met-hydro |
| 18 | Standard Class B Position Report | Có | Vị trí tàu Class B |
| 19 | Extended Class B Position Report | Có | Vị trí + vài thông tin mở rộng Class B |
| 21 | Aids-to-Navigation Report | Có | AtoN: tên, loại báo hiệu, vị trí, virtual/off-position |
| 24 | Static Data Report | Có | Static data Class B |

## 11. Type 1/2/3: Position Report Class A

Đây là nhóm message vị trí tàu quan trọng nhất cho bản đồ realtime.

```mermaid
flowchart LR
    T123["AIS type 1/2/3"] --> Fields["MMSI, nav_status, ROT,<br/>SOG, accuracy, lon, lat,<br/>COG, heading, timestamp"]
    Fields --> Normalize["Chuẩn hóa đơn vị<br/>lon/lat độ, SOG knot, COG độ"]
    Normalize --> Redis["Redis GEO + position"]
    Normalize --> DB["ship_position"]
    Normalize --> WS["ship_forward"]
```

Các trường thường dùng trong source:

| Trường source | Ý nghĩa | Công thức trong code |
|---|---|---|
| `mmsi` | Định danh tàu | `aisMessage.getUserId()` |
| `turn` | Rate of turn | `getRot()` |
| `speed` | Speed over ground | `getSog() / 10.0` |
| `accuracy` | Position accuracy | `getPosAcc() == 1` |
| `lon` | Kinh độ | `getPos().getLongitude() / 600000.0` |
| `lat` | Vĩ độ | `getPos().getLatitude() / 600000.0` |
| `course` | Course over ground | `getCog() / 10.0` |
| `heading` | True heading | `getTrueHeading()` |
| `second` | UTC second | `getUtcSec()` |
| `raim` | RAIM flag | `getRaim() == 1` |

## 12. Type 5: Static and Voyage Related Data

Type 5 không phải message vị trí chính. Nó bổ sung thông tin nhận dạng và voyage cho MMSI.

| Trường | Ý nghĩa |
|---|---|
| `imo` | Số IMO |
| `callsign` | Hô hiệu |
| `shipname` | Tên tàu |
| `ship_type` | Loại tàu |
| `to_bow`, `to_stern`, `to_port`, `to_starboard` | Kích thước tương đối từ anten AIS |
| `draught` | Mớn nước |
| `destination` | Điểm đến |
| `dte` | Data terminal equipment flag |

Trong hệ VMS, khi type 5 đến, adapter gọi `message5(...)`, cập nhật `ship_info`, sau đó cache `ship-info-{mmsi}` trong Redis.

## 13. Type 18/19/24: Class B

| Type | Vai trò |
|---:|---|
| 18 | Vị trí Class B chuẩn |
| 19 | Vị trí Class B mở rộng, có thể chứa thêm tên/loại/kích thước |
| 24 | Static data report Class B, thường chia phần A/B |

Trong source:

- Type 18/19 đi qua `message1819(...)`.
- Type 24 đi qua `shipInfoTask(...)`.
- `ship_class` được đặt là `B` cho type 18/19.

## 14. Type 21: AtoN report

Type 21 dùng cho báo hiệu hàng hải AIS AtoN.

| Trường | Ý nghĩa |
|---|---|
| `mmsi` | MMSI của AtoN |
| `aid_type` | Loại báo hiệu |
| `name`, `name_ext` | Tên báo hiệu |
| `lon`, `lat` | Vị trí |
| `accuracy` | Độ chính xác vị trí |
| `off_position` | Báo hiệu lệch khỏi vị trí kỳ vọng |
| `virtual_aid` | Báo hiệu ảo |
| `assigned` | Đang dùng assigned mode |

Flow trong hệ VMS:

```mermaid
sequenceDiagram
    participant AIS as AIS type 21
    participant Adapter as MessageServiceImpl.message21
    participant Cache as cacheAtonInfo
    participant DB as aton_info
    participant Warn as AisWarningService
    participant WS as WebSocket

    AIS->>Adapter: Decode type 21
    Adapter->>Cache: Upsert AtonInfo theo MMSI
    Adapter->>Warn: checkAtonSettings_21(mmsi, lat, lon)
    Warn-->>WS: warning_forward nếu lệch vị trí
    Adapter-->>DB: atonInfoTask lưu định kỳ
```

## 15. Type 6 và 8: binary application-specific message

Type 6 và type 8 là “vỏ” cho dữ liệu nhị phân ứng dụng:

| Type | Tính chất | Có đích cụ thể? |
|---:|---|---|
| 6 | Binary Addressed Message | Có destination MMSI |
| 8 | Binary Broadcast Message | Broadcast |

Bên trong type 6/8 thường có:

| Trường | Ý nghĩa |
|---|---|
| `DAC` | Designated Area Code |
| `FI` | Function Identifier |
| binary payload | Dữ liệu ứng dụng phụ thuộc DAC/FI |

Trong code `adapter`, type 6 và 8 được parse bằng `AisApplicationMessage.getInstance(...)`, sau đó rẽ sang các class như `AisAtoN`, `AisAtoN00`, `MetHyd11`, `MetHyd31`.

```mermaid
flowchart TD
    T6T8["Type 6 / Type 8"] --> Header["AIS header + DAC/FI"]
    Header --> Dispatch{"DAC/FI ứng với gì?"}
    Dispatch --> AtoN["AtoN telemetry<br/>pin, đèn, analog, current"]
    Dispatch --> Weather["Met/Hydro<br/>gió, sóng, áp suất, dòng chảy"]
    Dispatch --> Unknown["Unknown ASM<br/>giữ raw/debug"]
    AtoN --> Alert["So ngưỡng aton_settings"]
    Weather --> Store["Lưu ais_weather"]
```

## 16. Flow decode chuẩn từ một dòng AIVDM đến object nghiệp vụ

```mermaid
flowchart TD
    Start["Nhận raw line"] --> Trim["Trim CR/LF"]
    Trim --> Prefix{"Bắt đầu !AIVDM hoặc !AIVDO?"}
    Prefix -- Không --> Drop["Bỏ qua"]
    Prefix -- Có --> Split["Tách phần trước/sau *"]
    Split --> Check["Tính XOR checksum"]
    Check --> CheckOK{"Checksum đúng?"}
    CheckOK -- Không --> Invalid["Đưa invalid/dead-letter"]
    CheckOK -- Có --> Parse["Parse fields: total, number, seq,<br/>channel, payload, fill"]
    Parse --> Frag{"Multi-fragment?"}
    Frag -- Có --> Assemble["Ghép fragment theo seq/channel"]
    Frag -- Không --> Ready["Payload sẵn sàng"]
    Assemble --> Ready
    Ready --> Armor["Decode payload 6-bit ASCII"]
    Armor --> Fill["Bỏ fill bits cuối"]
    Fill --> Type["Đọc 6 bit đầu: message type"]
    Type --> Schema["Chọn schema bit field theo type"]
    Schema --> Fields["Đọc MMSI, lon, lat, speed..."]
    Fields --> Validate["Validate range và giá trị đặc biệt"]
    Validate --> Normalize["Chuẩn hóa đơn vị"]
    Normalize --> Business["Object nghiệp vụ: Ship/AtoN/Weather/Warning"]
```

## 17. Flow thực tế trong source VMS

```mermaid
sequenceDiagram
    participant TCP as AIS TCP source
    participant Raw as ais-message-raw
    participant MQ as RabbitMQ
    participant Consumer as MessageConsumer
    participant Decoder as MessageServiceImpl
    participant Redis as Redis
    participant DB as PostgreSQL
    participant Warn as AisWarningServiceImpl
    participant WS as WebSocket
    participant FE as VMS_React

    TCP-->>Raw: Dòng !AIVDM/!AIVDO
    Raw->>Raw: startswith + dedupe gần nhất
    Raw->>MQ: JSON {host, port, id, timestamp, data: base64, decoded}
    MQ-->>Consumer: @RabbitListener("ais.raw.queue.key")
    Consumer->>Decoder: processMessage(RawMessageDto)
    Decoder->>Decoder: Base64 decode -> Vdm.parse -> AisMessage.getInstance
    alt Type 1/2/3
        Decoder->>DB: save ship_position
        Decoder->>Redis: GEO connection-{id}; SET position-{mmsi}
        Decoder->>Warn: checkPositionShip
        Decoder->>WS: ship_forward
    else Type 5/24
        Decoder->>DB: upsert ship_info
        Decoder->>Redis: SET ship-info-{mmsi}
        Decoder->>WS: ship_forward
    else Type 18/19
        Decoder->>DB: save ship_position class B
        Decoder->>Redis: GEO/position
        Decoder->>Warn: checkPositionShip
        Decoder->>WS: ship_forward
    else Type 6/21
        Decoder->>DB: update/cache aton_info
        Decoder->>Warn: checkAtonSettings
        Decoder->>WS: aton_forward
    else Type 8
        Decoder->>DB: upsert ais_weather
        Decoder->>WS: weather_forward
    end
    Warn->>DB: ais_warning_notification / ais_warning_follow
    Warn->>WS: warning_forward
    WS-->>FE: JSON message
    FE->>FE: Cập nhật OpenLayers feature
```

## 18. Chuẩn JSON nội bộ của hệ VMS

### 18.1 Raw AIS vào RabbitMQ

`ais-message-raw/main.py` publish:

```json
{
  "host": "113.160.111.37",
  "port": 6663,
  "id": 1,
  "timestamp": 1710000000.123,
  "data": "IUFJVkRNLDEsMSwsQi...",
  "decoded": "!AIVDM,1,1,,B,..."
}
```

| Trường | Ý nghĩa |
|---|---|
| `host`, `port` | Nguồn AIS TCP |
| `id` | `connection_id` trong hệ thống |
| `timestamp` | Thời gian nhận tại collector |
| `data` | Dòng NMEA gốc được base64 hóa |
| `decoded` | Dòng text NMEA để log/debug |

### 18.2 Message forward qua WebSocket

Adapter gửi dạng:

```json
{
  "type": "CONNECTION",
  "channel": "ship_forward",
  "id": 1,
  "data": {
    "mmsi": "123456789",
    "lon": 106.8,
    "lat": 20.8,
    "speed": 10.5,
    "course": 92.1
  }
}
```

Các channel chính:

| Channel | Ý nghĩa |
|---|---|
| `ship_forward` | Tàu realtime |
| `aton_forward` | AtoN realtime |
| `weather_forward` | Weather/met-hydro |
| `warning_forward` | Cảnh báo |
| `notification` | Thông báo hệ thống, ví dụ xử lý ENC xong |

## 19. Lưu trữ realtime và lịch sử

```mermaid
flowchart LR
    Decode["Decode AIS"] --> Hot["Dữ liệu nóng"]
    Decode --> History["Dữ liệu lịch sử"]
    Hot --> RedisGeo["Redis GEO<br/>connection-{id}"]
    Hot --> RedisKV["Redis KV<br/>position-{mmsi}<br/>ship-info-{mmsi}"]
    Hot --> CurrentDB["ship_position<br/>aton_info<br/>ais_weather"]
    CurrentDB --> Backup["Job 00:30"]
    Backup --> HistDB["ship_position_history<br/>ship_position_avail"]
```

Lý do tách:

- Redis dùng để vẽ bản đồ nhanh theo viewport.
- `ship_position` giữ dữ liệu nóng/gần hiện tại.
- `ship_position_history` giữ dữ liệu đã backup để truy vấn hành trình.
- `ship_info` và `aton_info` giữ trạng thái tổng hợp mới nhất theo MMSI.

## 20. Các lỗi dữ liệu AIS thường gặp và cách xử lý

| Lỗi | Dấu hiệu | Cách xử lý khuyến nghị |
|---|---|---|
| Checksum sai | Suffix `*hh` không khớp | Drop hoặc log invalid |
| Thiếu fragment | `total > 1` nhưng không đủ câu | Buffer có timeout, sau timeout bỏ |
| Fill bits sai | Decode lệch độ dài, nhất là message dài | Decoder nên khoan dung trong giới hạn hợp lý |
| Tọa độ invalid | lon/lat ngoài range hoặc giá trị “not available” | Không render, vẫn có thể log |
| MMSI không hợp lệ | Không đủ 9 chữ số hoặc category lạ | Đánh dấu suspicious |
| Static data đến muộn | Có vị trí nhưng chưa có tên tàu | Render bằng MMSI trước, bổ sung tên sau |
| Trùng message | Nguồn relay gửi lặp | Dedupe theo payload/timestamp/MMSI |
| Out-of-order | Message cũ đến sau message mới | So thời gian trước khi overwrite state |
| Spoofing/sai danh tính | MMSI nhảy vị trí phi lý | Cần rule/anomaly detection ngoài decode cơ bản |

## 21. Checklist thiết kế một AIS decoder tốt

1. Nhận dòng theo newline, giữ nguyên raw line để audit.
2. Chỉ parse `!AIVDM` và `!AIVDO` nếu hệ chỉ cần AIS.
3. Kiểm tra checksum trước khi decode.
4. Hỗ trợ multi-fragment với timeout.
5. Decode payload 6-bit đúng quy tắc.
6. Bỏ fill bits ở cuối.
7. Đọc header chung: type, repeat, MMSI.
8. Dispatch theo message type.
9. Chuyển signed integer/two's complement đúng cho lon/lat.
10. Chuẩn hóa đơn vị: knot, độ, timestamp.
11. Validate range và giá trị “not available”.
12. Tách object nghiệp vụ: ship position, ship static, AtoN, weather, warning.
13. Lưu raw + normalized để debug.
14. Dùng cache/Redis cho realtime, DB cho lịch sử.
15. Có cơ chế chống lặp và chống out-of-order.

## 22. Mapping trực tiếp với source code hiện tại

| Nguyên lý AIS | File trong source |
|---|---|
| Nhận TCP line AIVDM/AIVDO | `ais-message-raw/main.py` |
| Đưa raw AIS vào queue | `ais-message-raw/main.py`, RabbitMQ exchange/queue |
| Consume raw AIS | `adapter/adapter/src/main/java/com/vms/ais/adapter/service/rabbitmq/MessageConsumer.java` |
| Decode VDM/AIS message | `adapter/adapter/src/main/java/com/vms/ais/adapter/service/impl/MessageServiceImpl.java` |
| Xử lý tàu type 1/2/3 | `message123(...)` |
| Xử lý tàu type 18/19 | `message1819(...)` |
| Xử lý static type 5/24 | `message5(...)`, `shipInfoTask(...)` |
| Xử lý AtoN type 6/21 | `message6(...)`, `message21(...)` |
| Xử lý weather type 8 | `message8(...)` |
| Kiểm tra cảnh báo | `AisWarningServiceImpl.java` |
| API lấy vị trí theo viewport | `vms-backend/.../ShipServiceImpl.java#getCurrentShipPosition` |
| Render realtime | `VMS_React/src/helpers/hooks/useMapFeature.js` |
| Bản đồ OpenLayers | `VMS_React/src/pages/BanDo/index.js` |

## 23. Sơ đồ tổng hợp cuối cùng

```mermaid
flowchart TD
    A["AIS radio message<br/>ITU-R M.1371"] --> B["AIS receiver/gateway"]
    B --> C["AIVDM/AIVDO<br/>IEC 61162-1 / NMEA 0183"]
    C --> D["Transport thực tế<br/>Serial / TCP / UDP / file"]
    D --> E["Collector<br/>lọc, checksum, queue"]
    E --> F["Decoder<br/>6-bit payload -> bit fields"]
    F --> G{"Message type"}
    G --> H["Ship dynamic<br/>1/2/3/18/19"]
    G --> I["Ship static/voyage<br/>5/24"]
    G --> J["AtoN<br/>6/21"]
    G --> K["Weather/ASM<br/>8"]
    H --> L["Realtime map + history"]
    I --> L
    J --> M["AtoN state + alerts"]
    K --> N["Weather layer/dialog"]
    L --> O["Redis + PostgreSQL + WebSocket"]
    M --> O
    N --> O
```

## 24. Nguồn tham khảo

- ITU-R M.1371-6 (02/2026), `Technical characteristics for VHF automatic identification system using time division multiple access in the maritime mobile service`: https://www.itu.int/dms_pubrec/itu-r/rec/m/R-REC-M.1371-6-202602-I!!PDF-E.pdf
- GPSD, `AIVDM/AIVDO protocol decoding`: https://gpsd.gitlab.io/gpsd/AIVDM.html
- IEC 61162-1:2024 catalog entry, có mục VDM/VDO trong maritime digital interfaces: https://standards.iteh.ai/catalog/standards/sist/261d66dc-f311-4c49-a9ae-bb453b7e32b7/sist-en-iec-61162-1-2024
- USCG NAVCEN, AIS FAQ và yêu cầu vận hành AIS: https://www.navcen.uscg.gov/ais-frequently-asked-questions

## 25. Kết luận

AIS message nhìn bên ngoài chỉ là một dòng text `!AIVDM`, nhưng bên trong là nhiều lớp chuẩn xếp chồng: VHF/TDMA của ITU-R M.1371, sentence encapsulation của IEC 61162-1/NMEA 0183, payload 6-bit ASCII, rồi đến schema bit field theo từng message type. Trong hệ VMS này, phần `ais-message-raw` nhận câu NMEA qua TCP, `adapter` decode theo AIS type, Redis giữ trạng thái realtime, PostgreSQL/PostGIS giữ dữ liệu nghiệp vụ/lịch sử, WebSocket đẩy message ra frontend và OpenLayers hiển thị tàu/AtoN/cảnh báo trên bản đồ.
