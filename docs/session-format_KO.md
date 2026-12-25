[English](session-format.md) · 한국어

# 세션 형식

**세션** 은 한 번 수집해서 나온 그림 폴더 하나다. 수집기 (로봇을 몰며 그림을 저장하는 프로그램) 와 data-studio 사이의 약속은 이것뿐이라, 이 형식으로 쓰기만 하면 어떤 로봇이든 data-studio 에 자료를 줄 수 있다. [srf-examples 의 `recycling-ws/data-maker`](https://github.com/dooboostore-robotics/srf-examples/tree/main/examples/recycling-ws/data-maker) 에 본보기 수집기 둘이 있다. `maker` (진짜 로봇을 움직이며 손목 카메라를 저장하는 Qt 앱) 와 `engine-simulator-detector` (시뮬레이터에서 정답까지 거저 나오는 그림) 이고, 둘 다 꼭 이 형식으로 쓴다.

가장 작은 예는 [`examples/minimal-session/`](../examples/minimal-session) 에 있다.

## 폴더 모양

```text
<session>/
├── session.json            optional  what was collected: steps, settings (read for step titles and order)
├── frames.jsonl            optional  one line per capture: robot state at that moment (kept, not read)
├── result.json             optional  how the run ended (kept, not read)
├── labels.jsonl            written   boxes per image — written by data-studio, may be pre-filled by the collector
├── <step>/                 one folder per step of the run, e.g. 01_forward
│   ├── <camera>/0001.jpg   images of one camera, e.g. rs_color, pi_color, cam_color
│   ├── <cam>_depth/…       auxiliary images (any folder whose name contains "depth"): kept, not labeled
│   └── <cam>_depth_vis/…   if <camera> is <cam>_color, a same-named .jpg here is shown next to the image
└── <step>/…
```

data-studio 에 꼭 필요한 것은 그림뿐이다.

- 그림은 `.jpg`, `.jpeg`, `.png` 이다.
- 자리는 `<step>/<camera>/<file>` (수집기의 모양), `<step>/<file>`, 세션 폴더 바로 아래, 셋 다 된다. 사진만 든 평범한 폴더도 올바른 세션이다.
- 폴더 안에서는 파일 이름이 숫자면 숫자 차례 (`10.jpg` 보다 `2.jpg` 가 먼저), 아니면 이름 차례다.
- 그림은 **key** 로 알아본다. 세션에서 본 경로이고 `/` 로 잇는다 (예: `01_forward/rs_color/0001.jpg`).
- `session.json`, `frames.jsonl`, 또는 그림 (바로 아래나 한두 단계 아래) 이 있으면 세션으로 친다. `--sessions` 는 그 아래 세 단계까지에서 가장 위에 있는 세션 폴더들을 보여 준다.

**step 은 내보낼 때 중요하다.** 한 step 안의 그림들은 거의 같다 (로봇이 거의 안 움직였으니까). 그래서 그림이 아니라 step 으로 나눈다. step 을 이름 차례로 세어 `index % 10 == 8` → val, `== 9` → test, 나머지는 train 이다. 찍은 차례로 정렬되게 이름을 지는다 (`01_…`, `02_…`). 나누는 것을 정해 두고 싶은 수집기는 step 이름을 거기에 맞추면 된다. `engine-simulator-detector` 는 train 을 `01_sim` … `08_sim` 에 나눠 담고 val 은 `09_sim`, test 는 `10_sim` 에 둔다. 세션 폴더 바로 아래에 둔 그림은 한 장씩 나눈다.

## `session.json` (없어도 됨)

아무 JSON 객체나 된다. data-studio 는 `steps` 만 읽고, 나머지는 사람과 다른 도구를 위해 남겨 둔다.

| 칸 | 꼭 있어야 하나 | 뜻 |
|---|---|---|
| `steps` | 아니오 | `[{"dir": "01_forward", "title": "Forward", "count": 5}, …]` — step 폴더, 보일 제목, 찍을 그림 수. 라벨러의 step 차례를 정한다; 안 적힌 step 은 이름 차례로 뒤에 붙는다. |
| `app`, `created_at`, `robot`, `topics`, `settings`, … | 아니오 | 자유롭게: 어느 수집기인지, 언제, 로봇 주소, 토픽, 실행 설정. |

## `frames.jsonl` (없어도 됨)

찍을 때마다 JSON 객체 하나씩, 도는 동안 써 나간다. data-studio 는 읽지 않는다. 그림마다 그때의 로봇 상태를 적어 두는 것이고, 나중에 쓴다 (자세를 넣은 학습, 모방 학습 등). 본보기 수집기는 이렇게 쓴다.

| 칸 | 뜻 |
|---|---|
| `index` | 세션 안에서 몇 번째로 찍었나, 1 부터 |
| `phase` · `phase_title` · `phase_index` · `phase_step` · `phase_count` | step 폴더, 그 제목, step 번호 (0 부터), step 안의 그림 번호 (1 부터), step 에서 찍을 그림 수 |
| `time` | 찍은 때의 현지 시각, ISO 8601 |
| `<camera>` | 카메라마다 그림 key, 예: `"rs_color": "01_forward/rs_color/0001.jpg"` (그 카메라에 프레임이 없었으면 `""`); 깊이도 같다 (`rs_depth`, `rs_depth_vis`, …) |
| `size` | `{"<camera>": [width, height]}` |
| `odom` | `{"x", "y", "yaw"}` — odometry 로 본 몸의 자리 (m, rad) |
| `joints` | `{"<joint name>": position}` — 팔 관절의 자리 (rad) |
| 그 밖 | 수집기마다 다름: `stamp`, `depth_stats`, `path_m`, `target`, `scene`, `source`, … |

## `labels.jsonl`

라벨이 있는 그림마다 JSON 객체 하나, key 차례로 놓인다. data-studio 가 쓴다 (한 번에 바꿔 쓰고, 앞의 것은 `labels.jsonl.bak` 으로, 읽을 수 없는 파일은 `labels.jsonl.broken` 으로 옮긴다). 정답을 아는 수집기 (시뮬레이터) 는 `"source": "auto"` 로 직접 써도 되고, 그러면 라벨러가 그 그림들을 초안으로 보여 준다.

```json
{"image": "01_forward/rs_color/0001.jpg", "width": 640, "height": 360, "source": "labeler",
 "objects": [{"category": "cup", "variant": "cup/mug", "bbox": [120, 210, 178, 290],
              "visible": true, "visible_ratio": 1.0, "score": 0.42, "lying": true, "axis_deg": 30.0,
              "polygon": [[121, 212], [176, 214], [170, 288]]}]}
```

줄마다:

| 칸 | 꼭 있어야 하나 | 뜻 |
|---|---|---|
| `image` | 예 | 그림의 key |
| `width` · `height` | 예 | 그림 크기, 픽셀 |
| `objects` | 예 | 네모들, 아래 |
| `source` | 예 | `labeler` = 사람이 확인함 · `auto` = 아직 아무도 확인하지 않은 초안 (모델, 복사, 수집기). 모두 달라고 하지 않으면 내보내기는 `labeler` 줄만 가져간다. |
| `edited` | 아니오 | 사람이 손으로 네모를 고쳤으면 `true` ("모두 초안" 이 그 그림을 건드리지 않는다) |
| `camera` | 아니오 | `{"fx", "fy", "cx", "cy", "world_from_optical": {"t": [x,y,z], "r": [숫자 9 개, 행 먼저]}}` — 물체의 자세까지 있으면 라벨러가 물체의 면을 그린다 |
| 그 밖 | 아니오 | 수집기마다 다름 (`markers`, `robot`, `scene`, `depth`, …): 사람이 그림을 저장해도 남는다 |

물체마다:

| 칸 | 꼭 있어야 하나 | 뜻 |
|---|---|---|
| `variant` | 예 | 클래스 이름, `--classes` 가운데 하나 |
| `category` | 예 | `variant` 에서 첫 `/` 앞부분 (`/` 가 없으면 이름 전부) |
| `bbox` | 예 | `[x0, y0, x1, y1]`, 원래 픽셀로 |
| `visible` · `visible_ratio` | 아니오 | 조금이라도 보이나 · 보이는 비율 (기본 `true` · `1.0`) |
| `score` | 아니오 | drafter 의 확신도 |
| `polygon` | 아니오 | 보이는 윤곽 `[[x, y], …]`, 원래 픽셀로 |
| `lying` · `axis_deg` | 아니오 | 누웠나 (방향에 뜻이 있나) · 화면에서 본 긴 축의 각도, +x 에서 +y (아래) 쪽으로, `(-90, 90]`; 섰거나 모르면 `null` |
| `direction` | 아니오 | 긴 축이 화면에서 가리키는 쪽: `U` `D` `L` `R` |
| `world` · `yaw` · `roll` · `camera_xyz` | 아니오 | 시뮬레이터가 준 3D 자세 (m, rad; `camera_xyz` = 카메라 optical 좌표로 본 가운데). 사람이 네모를 저장해도 남는다. |
| `face_vec` · `face_hidden` · `face_front_deg` · `face_top_deg` · `axis_len_px` | 아니오 | 라벨러에서 손으로 정한 면의 좌표축 |

## `imported_from.txt`

라벨러의 **Import** (`--import-from`) 가 쓴다. 복사본이 온 원래 세션의 경로이고 **Restore original** 이 쓴다. `--import-from` 아래의 원본은 고치려고 여는 일이 없다.
