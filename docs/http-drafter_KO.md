[English](http-drafter.md) · 한국어

# HTTP drafter

`--detect-url http://host:port` 를 주면 아무 검출 서버나 네모의 초안을 그릴 수 있다. 어떤 프레임워크로 만든 자기 검출기든, 이 컴퓨터든 다른 컴퓨터든 된다. 라벨러의 모델 메뉴에서 **Detection server (HTTP)** 를 고르고, 그 서버의 모델 하나를 고른다.

## 규약

**`GET <url>/health`** → 서버가 가진 모델:

```json
{"ok": true, "models": ["v1", "v2"]}
```

**`POST <url>/detect/<model>`** — `multipart/form-data`, 부분 둘:

| 부분 | 내용 |
|---|---|
| `info` | JSON `{"encoding": "png", "width": 640, "height": 360}` |
| `image` | 그림의 바이트 (PNG) |

답:

```json
{"ok": true,
 "objects": [{"category": "cup", "label": "mug", "bbox": [120, 210, 478, 790], "score": 0.91,
              "polygon": [[80, 76], [170, 76], [170, 284]]}]}
```

| 칸 | 꼭 있어야 하나 | 뜻 |
|---|---|---|
| `category` · `label` | 예 | `label` 이 클래스 이름이면 그것, 아니면 `category/label`, 그것도 아니면 [`match_class`](../src/data_studio/classes.py) 가 찾은 것 (별명, 그다음 낱말). 어느 클래스에도 안 맞는 물체는 버린다. |
| `bbox` | 예 | `[x0, y0, x1, y1]`, 그림의 폭 / 높이를 **0..1000** 으로 본 값 |
| `score` | 아니오 | 확신도; 라벨러의 확신도 슬라이더보다 낮은 물체는 버린다 |
| `polygon` | 아니오 | 윤곽, 보낸 그림의 **픽셀** 로 |

`{"ok": false, "error": "…"}` (상태 코드는 상관없음) 이면 라벨러에 그대로 보인다. 답의 다른 칸은 보지 않는다.

srf-examples 의 분리수거 로봇에 있는 [`examples/recycling-ws/tools/detect_server.py`](https://github.com/dooboostore-robotics/srf-examples/blob/main/examples/recycling-ws/tools/detect_server.py) 는 이 규약을 그대로 쓴다.
