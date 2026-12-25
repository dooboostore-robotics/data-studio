English · [한국어](architecture_KO.md)

# Architecture

> **Summary**: One small web server (Python standard library) over plain folders. The page draws and edits boxes; the server reads and writes one `labels.jsonl` per session. Models are optional: each drafter loads its own library on first use.

## Parts

```mermaid
flowchart LR
    C["collector<br/>any robot"] -- "images" --> S[("session folder")]
    UI["artifacts/web<br/>&lt;data-labeler&gt;"] <-- "HTTP API" --> SV["server · labeling/api"]
    SV <-- "labels.jsonl" --> S
    SV --> D["drafters<br/>DINO · YOLO · HTTP · SAM"]
    SV --> X["labeling/export"]
    X --> DS[("dataset<br/>train · val · test")]
```

| Part | Code | What it does |
|---|---|---|
| server | `server.py` · `page.py` | Both pages (`/labeler`, `/editor`) and the front door (`/`), who may come in |
| labeling | `labeling/api.py` | The HTTP API below, static boxes, clean-up after drafting |
| sessions | `labeling/sessions.py` | Finds sessions and images, reads and writes labels, import and restore. Keeps every path inside the given folders |
| labels | `labeling/labels.py` | Box, outline and long-axis geometry, duplicates, include / exclude, faces of simulator objects |
| drafters | `drafters/` | `detect(...) -> (objects, device)` and `health()` |
| classes | `classes.py` | The class file; a drafter's word → a class |
| export | `labeling/export.py` | Reviewed labels of several sessions → one dataset, split by step |

## Threads

One thread per HTTP request (`ThreadingHTTPServer`). Writing labels, and exporting them, take one lock. Each model has its own lock, so one model drafts one image at a time.

## Flow

```mermaid
sequenceDiagram
    participant P as person (page)
    participant S as server
    participant D as drafter
    P->>S: POST /api/autolabel
    S->>D: detect(image)
    alt the model is missing or the server is down
        D-->>S: error
        S-->>P: error text, labels unchanged
    else
        D-->>S: boxes with the drafter's words
        S->>S: words to classes, clean up, static boxes
        S-->>P: boxes and what was filtered out
    end
    P->>S: POST /api/label (corrected, reviewed)
    S->>S: write labels.jsonl, keep the old one as .bak
    P->>S: POST /api/export
    S-->>P: dataset folder, boxes per class, train command
```

## States

An image, by the `source` of its row in `labels.jsonl`:

```mermaid
stateDiagram-v2
    [*] --> None: no row
    None --> Draft: auto label, copy previous, collector
    None --> Reviewed: drawn by hand and saved
    Draft --> Draft: edited (kept by "auto all")
    Draft --> Reviewed: Enter, Save, Review all
    Reviewed --> Draft: Restore original
```

Draft = `auto`, Reviewed = `labeler`. Export takes only Reviewed unless asked for all.

## Messages

No topics: data-studio does not know any robot. Its interfaces are the [session format](session-format.md), the [HTTP drafter protocol](http-drafter.md) and the page's own API:

| Method | Path | What it does |
|---|---|---|
| GET | `/api/health` | State of every drafter |
| GET | `/api/sessions` · `/api/session` · `/api/image` · `/api/labels` | List, one session's images, one image, all rows |
| GET | `/api/importable` · `/api/export-info` | What Import and Export can offer |
| POST | `/api/autolabel` · `/api/refine` | Draft one image · box → mask |
| POST | `/api/label` · `/api/review` · `/api/restore` | Save one image · mark reviewed · original labels back |
| POST | `/api/import` · `/api/export` | Copy a session into `--sessions` · write a dataset |

It listens on `127.0.0.1` unless `--host` says otherwise; other devices then type the PIN shown on the terminal. Requests from another web page are refused (`Host`, `Origin`), POST takes JSON only, and nothing outside `--sessions` is opened.
