[English](README.md) · 한국어

# data-studio

**상자는 모델이. 확인은 사람이.** 로봇이 찍은 사진을 학습 데이터로 만드는 작은 웹 앱이다. 내 컴퓨터에서 돈다. [소개 페이지](https://dooboostore-robotics.github.io/data-studio).

![라벨 화면: 사진 목록, 버튼, 상자 둘이 그려진 사진](docs/images/front/hero.jpg)

*이 저장소의 예제 세션을 연 라벨 화면.*

| 모델이 먼저 그린다 | 정하는 것은 사람 | 공정하게 나눈다 |
|---|---|---|
| Grounding DINO, YOLO, 또는 내 검출기가 상자의 초안을 그린다. | 틀린 곳을 고치고 Enter를 누르면 다음 사진이다. 확인한 사진만 내보낸다. | 같은 단계의 사진은 서로 닮아서, 학습과 시험에 함께 들어가지 않게 나눈다. |

## 해 보기: 라벨에서 데이터셋까지

저장소에 사진 세 장짜리 세션이 있다. 하나는 확인함, 하나는 초안, 하나는 라벨 없음이다. 내보내는 데는 Python만 있으면 된다:

```bash
PYTHONPATH=src python3 -m data_studio export \
  --session examples/minimal-session --out v1 --all
```

```text
[export] v1: train 2 · val 0 · test 0 images
[export]   cup/mug: 2
[export]   obstacle/gripper: 2
```

`--all`은 초안까지 넣는다. 그림의 화면은 [빠른 시작](#빠른-시작)대로 연다.

## 녹화를 에피소드로

`data-studio serve --recordings` 는 srf 녹화 (`*.mcap`) 를 영상 편집기처럼 연다. 에피소드로 자르고, 성공과 실패를 표시하고, 되돌리고, 모방 학습용 LeRobot 데이터셋으로 내보낸다. 녹화 원본은 절대 고치지 않는다. 휴대폰 화면 크기에도 맞는다. 쓰는 법: [편집기](docs/editor_KO.md).

![편집기: 카메라 사진, 관절 값, 토막 하나가 있는 시간 막대](docs/images/editor.png)

## 무엇이 들어 있나

로봇 학습 데이터를 만들고 다듬는다 — 모델 초안이 붙는 검출 라벨과, 녹화에서 자른 모방 학습 에피소드.

모델이 상자 초안을 그리고, 사람이 고쳐서 이미지에 검토 표시를 하면, 검토한 이미지만 train / val / test 데이터셋으로
내보낸다. 작은 로컬 웹 앱으로 돌아간다(파이썬 표준 라이브러리 서버, HTML 페이지 하나).

## 흐름

```mermaid
flowchart LR
    S["세션 폴더<br/>이미지"] --> D["초안 모델<br/>상자 그림"]
    D --> P["사람<br/>고치고 검토"]
    P --> L["labels.jsonl"]
    L --> X["내보내기<br/>단계별 나눔"]
    X --> T["train · val · test"]
    T -. "학습 · 서버" .-> D
```

부분 · 스레드 · HTTP API · 이미지의 상태: [architecture](docs/architecture_KO.md).

- **어떤 로봇, 어떤 카메라든.** 입력은 [세션 폴더](docs/session-format_KO.md)이다: 단계 / 카메라 폴더에 든 이미지, 또는
  그냥 사진 폴더. 그 형식으로 쓰기만 하면 어떤 로봇이든 data-studio 에 데이터를 넣을 수 있고,
  [srf-examples `recycling-ws/data-maker`](https://github.com/dooboostore-robotics/srf-examples/tree/main/examples/recycling-ws/data-maker)
  의 수집기가 참고 구현이다.
- **클래스는 직접.** 클래스 목록은 넘겨 준 파일(`--classes`)에서 온다. 내장된 것은 없다.
- **갈아 끼우는 초안 모델.** Grounding DINO(텍스트 프롬프트), YOLO(ultralytics, COCO 또는 자체 가중치), HTTP 로 붙인 아무
  검출 서버(`--detect-url`, 예: 지금 학습 중인 검출기), 상자를 마스크로 다듬는 SAM2 / SAM.

## 빠른 시작

```bash
git clone https://github.com/dooboostore-robotics/data-studio.git && cd data-studio && ./run.sh --sessions examples --classes examples/classes.json
# → http://127.0.0.1:7860/
```

`run.sh` 는 처음 실행할 때 `.venv` 를 만들고([uv](https://github.com/astral-sh/uv) 가 있으면 그것으로, 없으면
`python -m venv`), YOLO 와 Grounding DINO 초안 모델을 포함해 data-studio 를 설치한 뒤 — torch 는 기계에 맞춰 고른다:
리눅스에서 `nvidia-smi` 가 되면 CUDA, 아니면 CPU(`TORCH=cuda|cpu` 로 강제) — 라벨러를 띄운다. 다음부터는 바로
뜬다. 끄려면 Ctrl+C 또는 `./stop.sh`(`--port N`).

| `run.sh` 환경 변수 | 기본값 | 의미 |
|---|---|---|
| `DATA_STUDIO_EXTRAS` | `yolo,groundingdino` | 설치할 것: `yolo`, `groundingdino`, `sam`, `sam2`. 비우면(`DATA_STUDIO_EXTRAS=`) 모델 없음 — 작고 빠르며 `--detect-url` 만 쓸 때 충분. 바꾸면 다시 설치한다. |
| `DATA_STUDIO_VENV` | `.venv` | 환경이 놓일 곳 |
| `PYTHON` | `python3` | 환경에 쓸 인터프리터(≥ 3.10) |
| `TORCH` · `TORCH_INDEX_URL` | `auto` · `…/whl/cu128` | torch 빌드와 CUDA 휠 인덱스 |
| `DATA_STUDIO_REUSE_SITE` | — | torch 등을 재사용할 다른 환경의 `site-packages` 폴더(디스크 절약) |

### pip 로

```bash
pip install "data-studio[yolo,groundingdino] @ git+https://github.com/dooboostore-robotics/data-studio.git"
data-studio serve --sessions ./sessions --classes ./classes.json --recordings ./recordings
data-studio export --session ./sessions/run_1 ./sessions/run_2 --out ./datasets/v1
python -m data_studio --help
```

추가 기능: `yolo`(ultralytics), `groundingdino`(transformers + torch), `sam`(segment-anything), `sam2`(의존성만 —
SAM2 자체는 `run.sh` 가 GitHub 에서 설치한다. pip 로는
`pip install --no-build-isolation --no-deps git+https://github.com/facebookresearch/sam2.git`), `all`. 추가 기능 없이도
라벨러는 돌아간다: 손 라벨링, 이전 이미지 상자 복사, HTTP 초안 모델, 내보내기.

## 클래스

`--classes` 는 다음 중 하나를 받는다:

```text
cup/mug            # 텍스트: 한 줄에 클래스 하나
bottle/plastic
```

```json
["cup/mug", "bottle/plastic"]
```

```json
{"classes": ["cup/mug", "cup/paper", "bottle/plastic"],
 "aliases": {"paper cup": "cup/paper", "cup": "cup/mug", "bottle": "bottle/plastic"}}
```

`category/name` 형식을 흔히 쓴다: `category` 는 라벨에 클래스와 함께 저장된다. 초안 모델은 자기 단어를 낸다
(Grounding DINO 구절, COCO 이름). 그 단어가 클래스 이름이거나, 별칭을 포함하거나(파일 순서대로 확인), 클래스(또는 `/`
뒷부분)와 같은 단어로 되어 있거나, 카테고리 이름이면(그 카테고리의 첫 클래스) 클래스가 된다. 나머지는 추측하지 않고
버린다. [`examples/classes.json`](examples/classes.json) 참고.

## 옵션

`data-studio serve --help` 가 전부 보여 준다. 각 옵션은 환경 변수로도 읽는다.

| 옵션 | 환경 변수 | 기본값 | 의미 |
|---|---|---|---|
| `--sessions` | `DATA_STUDIO_SESSIONS` | 끔 | 라벨링할 세션 폴더(UI 에서 그 아래 폴더를 열 수도 있음) |
| `--recordings` | `DATA_STUDIO_RECORDINGS` | 끔 | 자를 녹화 폴더 ([편집기](docs/editor_KO.md)). `--sessions` 와 `--recordings` 중 하나는 있어야 한다 |
| `--classes` | `DATA_STUDIO_CLASSES` | `--sessions` 와 함께 | 클래스 파일(위) |
| `--datasets` | `DATA_STUDIO_DATASETS` | `./datasets` | 내보낼 곳: `<datasets>/<name>/{train,val,test}/labels.jsonl` |
| `--host` · `--port` | `DATA_STUDIO_HOST` · `DATA_STUDIO_PORT` | `127.0.0.1` · `7860` | 주소(`0.0.0.0` 은 네트워크에 연다 — 다른 기기는 PIN 을 넣는다) |
| `--import-from` | `DATA_STUDIO_IMPORT_FROM` | 끔 | 원본 세션이 있는 읽기 전용 폴더. **Import** 가 하나를 `--sessions` 로 복사 |
| `--detect-url` | `DATA_STUDIO_DETECT_URL` | 끔 | HTTP 초안 모델의 검출 서버, 예: `http://127.0.0.1:8768` |
| `--yolo-model` | `DATA_STUDIO_YOLO_MODEL` | `yolo11n.pt` | YOLO 가중치: 이름 또는 `.pt` / `.onnx` 경로. 화면에서는 같은 폴더의 파일만 고를 수 있다 |
| `--prompt` | `DATA_STUDIO_PROMPT` | 클래스 이름에서 | Grounding DINO 프롬프트 |
| `--include` · `--exclude` | `DATA_STUDIO_INCLUDE` · `DATA_STUDIO_EXCLUDE` | — | 쉼표로 구분한 단어에 맞는 초안만 남김 / 버림(UI 에서도 바꿀 수 있음) |
| `--static-box LABEL:x0,y0,x1,y1[@MATCH]` | `DATA_STUDIO_STATIC_BOXES`(`;` 로 구분) | — | 항상 같은 자리에 있는 것, 예: 손목 카메라 아래의 집게(아래). 여러 번 지정 가능. |
| `--train-command` | `DATA_STUDIO_TRAIN_COMMAND` | — | 내보낸 뒤 복사할 수 있게 보여 줌. `{data}` = 데이터셋 폴더, `{name}` = 이름 |
| `--sam2-checkpoint` · `--sam2-config` | `SAM2_CHECKPOINT` · `SAM2_CONFIG` | `models/sam2/sam2.1_hiera_tiny.pt` · `configs/sam2.1/sam2.1_hiera_t.yaml` | SAM2([tiny 체크포인트](https://dl.fbaipublicfiles.com/segment_anything_2/092824/sam2.1_hiera_tiny.pt)) |
| `--sam-checkpoint` · `--sam-model-type` | `SAM_CHECKPOINT` · `SAM_MODEL_TYPE` | `models/sam/sam_vit_b_01ec64.pth` · `vit_b` | SAM1 대체([vit_b 체크포인트](https://dl.fbaipublicfiles.com/segment_anything/sam_vit_b_01ec64.pth)) |

상대 경로는 현재 디렉터리 기준이다. 모델은 처음 쓸 때 불러오고, 장치 순서는 CUDA → MPS → CPU 이다.
`GET /api/health` 가 초안 모델별 상태를 보여 준다.

## 초안 모델

| 초안 모델 | 용도 | 메모 |
|---|---|---|
| **Grounding DINO** | 텍스트 프롬프트로 상자 — 학습 불필요 | `IDEA-Research/grounding-dino-tiny`, 처음 쓸 때 내려받음 |
| **YOLO** | ultralytics 가중치로 상자 | 내 클래스로 학습한 모델은 그대로, COCO 이름은 별칭을 거침 |
| **검출 서버(HTTP)** | HTTP 엔드포인트 뒤의 아무 모델로 상자 | [프로토콜](docs/http-drafter_KO.md). 흔한 순환: 조금 라벨링 → 학습 → 서빙 → 나머지 초안은 그 모델이. |
| **SAM2 / SAM** | 선택한 상자를 마스크로 다듬기(`Refine with SAM`, `R`) | 더 꼭 맞는 상자, 윤곽(`polygon`), 방향. 설정하면 초안 상자마다 윤곽도 붙는다. |

초안 뒤 정리(서버에서): 포함 / 제외 목록(클래스 · 카테고리 · 초안 모델 단어에 부분 일치), 작은 상자를 감싸는 큰 상자
제거(체크박스), 거의 겹치는 것은 점수가 가장 높은 것만. 걸러진 상자는 회색 점선으로 보이며 — 오른쪽 클릭으로 그냥 쓰거나
포함 목록에 넣을 수 있다.

**고정 상자.** `--static-box obstacle/gripper:0.28,0.46,1,1@/rs_color/` 는 키에 `/rs_color/` 가 든 이미지에서 항상 같은
자리에 있는 것을 뜻한다(정규화 좌표). 그런 이미지의 초안을 만들 때, 대부분이 그 영역 안에 있고 아래 가장자리에 닿는
초안 상자는 버리고(모델은 집게 속에서 물건을 잘 본다), 그 클래스로 고정 상자 하나를 추가한다(**Add static boxes**
체크박스). 라벨은 클래스여야 한다.

## 작업 흐름

1. 세션, 카메라, 단계, 보기(전체 / 라벨 없음 / 미검토 / 검토됨)를 고른다.
2. *New image* 를 **Copy previous (else auto)** 로 둔다.
3. 첫 이미지: **Auto label (A)** → 상자와 클래스를 고침 → **Enter**(검토됨으로 저장, 다음 미검토 이미지로).
4. 다음 이미지: 이전 상자가 이미 복사돼 있다. 움직인 것만 끌거나 `Shift+화살표` 로 조금씩 → **Enter**.
5. **Review all** 은 현재 보기의 미검토 이미지를 지금 상자 그대로 검토됨으로 표시한다.
6. 이미지가 많으면 **Auto all unlabeled/unreviewed (Shift+A)** — 검토됐거나 손으로 고친 이미지는 건너뛴다.

초안, 복사, 편집은 검토 상태를 바꾸지 않고 바로 저장된다. `S`, **Save**, `Enter`, **✓ Review & next** 는 검토됨으로
저장한다. 목록 점: 초록 = 검토됨, 주황 = 초안, 회색 = 라벨 없음.

키: `Enter` 검토 · 다음 미검토 · `Shift+Enter` 검토 · 다음 · `←/p` `→/n` 이전 · 다음 · `a` 자동 ·
`Shift+A` 전부 자동 · `c` 이전 복사 · `s` 저장 · `r` SAM · `Delete` 상자 삭제 · `Tab` 다음 상자 · `1`–`9`, `0` 클래스 ·
`Ctrl+Z` 되돌리기 · `L` 누움 / 섬 · `[` `]` 긴 축 ∓5° · `Shift+L` 각도 지우기 · 휠 확대 ·
가운데 버튼 / Space+끌기 이동 · `f` 원래 크기 · `Esc` 선택 해제 · 상자 오른쪽 클릭 = 클래스 메뉴.

**방향.** 누운 물체는 `lying` 과 `axis_deg`(분홍 선)를 가진다: SAM 마스크 모양에서 정하거나, 손으로(`L`,
`[` `]`, 선 끝 끌기). **Set directions** 는 긴 축에서 기본 방향을 채운다.
**면.** 카메라와 3D 물체 자세가 있는 라벨(시뮬레이터에서 온 것)은 물체마다 면을 색으로 보여 준다.

**가져오기와 복원.** `--import-from` 이 있으면 **Import** 가 원본 세션을 `--sessions` 로 복사하고(덮어쓰지 않음) 어디서
왔는지 기억한다. **Restore original** / **Restore all** 은 원본 라벨을 되돌려 놓는다. 원본은 편집용으로 열지 않으므로
— 원본을 덮어쓰는 수집기를 다시 돌려도 검토한 라벨은 사라지지 않는다.

## 내보내기

위쪽 **Export dataset**: 세션과 이름(기본: 다음 빈 `vN`)을 고르면 → `<datasets>/<name>/{train,val,test}/labels.jsonl`,
클래스별 상자 수, 채워진 `--train-command`. 기본은 검토한 이미지만(체크박스로 초안 포함).
이미 있는 이름은 덮어쓰지 않는다. 터미널에서:

```bash
data-studio export --session sessions/run_1 sessions/run_2 --out datasets/v1     # --all: 초안 포함
```

- **단계별로** 나눈다(이미지 키의 첫 폴더): 세션마다 단계를 이름순으로 세어 `index % 10 == 8` → val,
  `== 9` → test, 나머지 train. 한 단계 안의 이미지는 거의 같아서, 이미지 단위로 나누면 train 이 val/test 로 샌다.
- 각 줄은 `image` 가 절대 경로인 라벨 행이다([필드](docs/session-format_KO.md#labelsjsonl)).
  이미지가 없어진 라벨은 버린다.

## 구조

```text
src/data_studio/
├── cli.py            data-studio serve | export
├── classes.py        클래스 파일, 초안 모델 단어를 클래스에 맞추기
├── labeling/         검출 라벨링: 화면이 묻는 것(api), 세션, 라벨 기하, 내보내기
├── studio/           편집기: 화면이 묻는 것(api), 녹화 읽기, 자른 자리, LeRobot 내보내기
├── server.py         웹 서버: 두 화면이 함께 쓴다. 다른 기기에는 PIN
├── page.py           빌드한 화면을 내준다
└── drafters/         grounding_dino · yolo · http · sam
artifacts/web/        화면: src 와 assets (TypeScript, 고칠 때만 필요), dist (빌드한 것)
artifacts/lang/       화면의 글, 언어마다 YAML 파일 하나
docs/                 구조, 편집기, 세션 형식, HTTP 초안 모델 프로토콜
examples/             classes.json, 최소 세션
tests/                unittest, 추가 의존성 없음
```

## 로드맵

- 녹화에서 바로 검출 라벨 달기, 편집기의 깊이 사진과 3D 화면.
- 같은 세션에서 만드는 다른 지도 학습 데이터셋.

## 개발

```bash
python -m pip install -e .
python -m unittest discover -s tests
```

[CONTRIBUTING.md](CONTRIBUTING.md) 참고. 변경 내역은 [CHANGELOG.md](CHANGELOG.md).

## 라이선스

[MIT](LICENSE)
