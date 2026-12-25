English · [한국어](http-drafter_KO.md)

# HTTP drafter

`--detect-url http://host:port` lets any detection server draft boxes — your own detector in any framework, on this
machine or another. Pick **Detection server (HTTP)** in the labeler's model menu and choose one of the server's
models.

## Protocol

**`GET <url>/health`** → the models the server offers:

```json
{"ok": true, "models": ["v1", "v2"]}
```

**`POST <url>/detect/<model>`** — `multipart/form-data` with two parts:

| Part | Content |
|---|---|
| `info` | JSON `{"encoding": "png", "width": 640, "height": 360}` |
| `image` | The image bytes (PNG) |

Reply:

```json
{"ok": true,
 "objects": [{"category": "cup", "label": "mug", "bbox": [120, 210, 478, 790], "score": 0.91,
              "polygon": [[80, 76], [170, 76], [170, 284]]}]}
```

| Field | Required | Meaning |
|---|---|---|
| `category` · `label` | yes | The class is `label` if that is a class name, else `category/label`, else whatever [`match_class`](../src/data_studio/classes.py) finds (aliases, then words). Objects that match no class are dropped. |
| `bbox` | yes | `[x0, y0, x1, y1]` normalized to **0..1000** of the image width / height |
| `score` | no | Confidence; objects below the labeler's confidence slider are dropped |
| `polygon` | no | Outline in **pixels** of the posted image |

`{"ok": false, "error": "…"}` (any status) is shown in the labeler. Other reply fields are ignored.

The recycling robot's [`examples/recycling-ws/tools/detect_server.py`](https://github.com/dooboostore-robotics/srf-examples/blob/main/examples/recycling-ws/tools/detect_server.py)
in srf-examples speaks this protocol as is.
