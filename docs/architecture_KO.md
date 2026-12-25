[English](architecture.md) · 한국어

# 구조

> **한 줄로**: 평범한 폴더 위에서 도는 작은 웹 서버 하나 (파이썬 표준 라이브러리) 이다. 페이지는 네모를 그리고 고치고, 서버는 세션마다 `labels.jsonl` 하나를 읽고 쓴다. 모델은 없어도 된다. drafter 마다 처음 쓸 때 자기 라이브러리를 불러온다.

## 부분

```mermaid
flowchart LR
    C["수집기<br/>아무 로봇"] -- "그림" --> S[("세션 폴더")]
    UI["artifacts/web<br/>&lt;data-labeler&gt;"] <-- "HTTP API" --> SV["server · labeling/api"]
    SV <-- "labels.jsonl" --> S
    SV --> D["drafter<br/>DINO · YOLO · HTTP · SAM"]
    SV --> X["labeling/export"]
    X --> DS[("데이터셋<br/>train · val · test")]
```

| 부분 | 코드 | 하는 일 |
|---|---|---|
| 서버 | `server.py` · `page.py` | 두 화면 (`/labeler`, `/editor`) 과 대문 (`/`), 누가 들어올 수 있는지 |
| 라벨링 | `labeling/api.py` | 아래의 HTTP API, 고정 네모, 초안을 그린 뒤의 정리 |
| 세션 | `labeling/sessions.py` | 세션과 그림을 찾고, 라벨을 읽고 쓰고, 가져오고 되돌린다. 모든 경로가 준 폴더 안에 머물게 한다 |
| 라벨 | `labeling/labels.py` | 네모 · 윤곽 · 긴 축의 셈, 겹친 것, 넣기 / 빼기, 시뮬레이터 물체의 면 |
| drafter | `drafters/` | `detect(...) -> (objects, device)` 와 `health()` |
| 클래스 | `classes.py` | 클래스 파일; drafter 의 낱말 → 클래스 |
| 내보내기 | `labeling/export.py` | 여러 세션의 확인된 라벨 → 데이터셋 하나, step 으로 나눈다 |

## 스레드

HTTP 요청마다 스레드 하나다 (`ThreadingHTTPServer`). 라벨 쓰기와 내보내기는 lock 하나를 같이 쓴다. 모델마다 자기 lock 이 있어서, 모델 하나는 한 번에 그림 한 장의 초안만 만든다.

## 흐름

```mermaid
sequenceDiagram
    participant P as 사람 (페이지)
    participant S as 서버
    participant D as drafter
    P->>S: POST /api/autolabel
    S->>D: detect(그림)
    alt 모델이 없거나 서버가 죽었다
        D-->>S: 오류
        S-->>P: 오류 글, 라벨은 그대로
    else
        D-->>S: drafter 의 낱말이 붙은 네모
        S->>S: 낱말을 클래스로, 정리, 고정 네모
        S-->>P: 네모와 걸러 낸 것
    end
    P->>S: POST /api/label (고치고 확인한 것)
    S->>S: labels.jsonl 을 쓰고 옛것은 .bak 으로 둔다
    P->>S: POST /api/export
    S-->>P: 데이터셋 폴더, 클래스별 네모 수, 학습 명령
```

## 상태

그림 한 장의 상태다. `labels.jsonl` 에서 그 줄의 `source` 로 정해진다.

```mermaid
stateDiagram-v2
    state "없음" as None
    state "초안" as Draft
    state "확인됨" as Reviewed
    [*] --> None: 줄이 없다
    None --> Draft: 자동 라벨, 앞 그림 복사, 수집기
    None --> Reviewed: 손으로 그려 저장
    Draft --> Draft: 고침 ("auto all" 이 건드리지 않는다)
    Draft --> Reviewed: Enter, Save, Review all
    Reviewed --> Draft: Restore original
```

초안 = `auto`, 확인됨 = `labeler` 이다. 모두 달라고 하지 않으면 내보내기는 확인된 것만 가져간다.

## 메시지

토픽은 없다. data-studio 는 어떤 로봇도 모른다. 바깥과 만나는 곳은 [세션 형식](session-format_KO.md), [HTTP drafter 규약](http-drafter_KO.md), 그리고 페이지가 쓰는 API 이다.

| Method | 경로 | 하는 일 |
|---|---|---|
| GET | `/api/health` | 모든 drafter 의 상태 |
| GET | `/api/sessions` · `/api/session` · `/api/image` · `/api/labels` | 목록, 세션 하나의 그림들, 그림 한 장, 모든 줄 |
| GET | `/api/importable` · `/api/export-info` | Import 와 Export 가 내놓을 수 있는 것 |
| POST | `/api/autolabel` · `/api/refine` | 그림 한 장의 초안 · 네모 → mask |
| POST | `/api/label` · `/api/review` · `/api/restore` | 그림 한 장 저장 · 확인 표시 · 원래 라벨로 되돌리기 |
| POST | `/api/import` · `/api/export` | 세션을 `--sessions` 로 복사 · 데이터셋 쓰기 |

`--host` 로 따로 말하지 않으면 `127.0.0.1` 에서만 듣는다. 다른 기기는 터미널에 나온 PIN 을 넣어야 한다. 다른 웹 페이지에서 온 요청은 거절하고 (`Host`, `Origin`), POST 는 JSON 만 받고, `--sessions` 밖은 열지 않는다.
