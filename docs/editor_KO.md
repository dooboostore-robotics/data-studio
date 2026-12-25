[English](editor.md) · 한국어

# 편집기: 녹화 → 에피소드

> **요약**: 녹화 (srf bag, `*.mcap`) 를 브라우저에서 영상 편집기처럼 연다. 에피소드로 자르고, 성공한 것을 표시하고, 그것만 LeRobot 데이터셋으로 내보낸다. 녹화 원본은 절대 고치지 않는다.

![편집기에서 연 녹화: 카메라, 관절 값, 토막 하나가 있는 시간 막대](images/editor.png)

## 시작

```bash
data-studio serve --recordings ./recordings --srf ./srf --lerobot-python ./lerobot-venv/bin/python
# → http://127.0.0.1:7860/editor
```

`run.sh` 로는 `DATA_STUDIO_EXTRAS= ./run.sh --recordings …` 로 켜면 라벨러의 초안 모델 (과 torch) 을 설치하지 않는다.

| 옵션 | 기본값 | 의미 |
|---|---|---|
| `--recordings` | 필수 | 녹화 폴더. 아래 폴더까지 찾는다 |
| `--srf` | `srf` | `srf` 프로그램. `srf bag export --format frames` 가 있어야 한다 |
| `--lerobot-python` | 끔 | LeRobot 0.7 이 깔린 파이썬. 없으면 내보내기만 안 된다 |
| `--datasets` | `./datasets` | 내보낸 것이 놓일 곳 |
| `--scratch` | 임시 폴더 | 화면에 보이려고 푼 사진: 많아야 2 GB, 오래된 것부터 지우고, 디스크는 20 GB 를 남긴다 |
| `--host` · `--port` | `127.0.0.1` · `7860` | 주소 |

`--host 0.0.0.0` 이면 같은 네트워크에서 열 수 있다. 다른 기기는 PIN 6 자리를 넣는다. PIN 은 data-studio 를 켠 터미널에 나오고 켤 때마다 바뀐다. 암호화 없는 HTTP 로 오가므로 믿는 네트워크에서만 쓴다. data-studio 를 켠 PC 는 PIN 이 필요 없다.

## 자르기

아직 아무도 자르지 않은 녹화는 토막 후보와 함께 열린다: 그리퍼가 닫혔다가 다시 열린 때마다 하나. 후보일 뿐이다. 성공인지는 사람이 정한다. 그 전에는 **안 봄** 이고 내보내지 않는다.

| 키 | |
|---|---|
| `Space` · `↑` `↓` | 재생 / 멈춤 · 빠르게, 느리게 |
| `←` `→` · `Shift` 와 함께 | 한 장 · 5 초 |
| `B` · `I` `O` | 나누기 · 시작 여기로, 끝 여기로 (시간 막대에서 가장자리를 끌어도 된다) |
| `T` · `Delete` | 정지한 앞뒤 다듬기 · 토막 버리기 |
| `Enter` · `N` | 성공, 다음 · 실패, 다음 |
| `Ctrl+Z` · `Ctrl+Shift+Z` | 되돌리기 · 다시 |

하는 대로 저장된다. 보고 있는 녹화와 시각은 주소에 있어서, 링크를 열면 같은 자리가 나온다. 휴대폰에서는 사진 · 성공 / 실패 · 시간 막대가 먼저 보이고, **편집** 을 누르면 자르는 단추가 나온다.

자른 자리는 녹화 옆 `<녹화>.studio/episodes.jsonl` 에 토막마다 한 줄로 남는다:

```json
{"start": 4.53, "end": 12.97, "result": "success", "reviewed": true, "task": "pick up the can", "cut_by": "person"}
```

`start` 와 `end` 는 녹화 시계의 초다. 두 창에서 같은 녹화를 바꾸면 나중 쪽에 알리고 저장된 것을 보인다.

## 모방 학습으로 내보내기

**내보내기** 는 LeRobot v3.0 데이터셋 `<datasets>/<이름>/{train,val,test}` 와 `source.json` 을 쓴다. `source.json` 에는 어느 녹화의 몇 초부터 몇 초까지인지, 옵션, 토막마다 이상했던 점이 있다. 있는 이름은 덮어쓰지 않는다. 터미널에서는:

```bash
data-studio export --format lerobot --root ./recordings --camera camera/color/image_raw \
  --srf ./srf --lerobot-python ./lerobot-venv/bin/python --task "pick up the can"
```

| 데이터셋 | 어디서 | 각 순간에 |
|---|---|---|
| `observation.images.*` | 고른 카메라 | 그때까지 온 마지막 사진 |
| `observation.state` | `joint_states`: 관절 4 개, 그리퍼 | 그때까지 온 마지막 값 |
| `action` | `arm_joint_command`: 관절 4 개, 그리퍼 · `cmd_vel`: 앞으로, 돌기 | 다음 순간 전의 마지막 명령 |

- 행동은 잰 값이 아니라 **보낸 명령** 이다: 그리퍼를 얼마나 세게 쥐려 했는지는 명령에만 있다.
- 관절 명령은 다음 명령까지 이어진다. 속도는 바퀴 제어기처럼 0.5 초가 지나면 0 으로 친다.
- 이 토픽만 들어간다. 이름에 `truth` 칸이 있는 토픽은 거절한다.
- 토막 단위로, 모든 녹화를 이름 순서로 세어 나눈다: `index % 10 == 8` → val, `== 9` → test. 토막이 9 개보다 적으면 모두 train 이다.
- 물체 검출 데이터는 그대로 [라벨러](../README_KO.md#내보내기) 에서 나온다.

아직 없는 것: 데이터셋의 깊이 사진, 바퀴 위 4 관절 팔이 아닌 로봇, 3D 화면, 녹화에서 바로 상자 라벨 달기.

## 화면 코드

`artifacts/web` 에 이 화면과 라벨러 화면이 같이 있다. `src` 는 [Simple Web Component](https://github.com/dooboostore-develop/packages/tree/main/%40dooboostore/simple-web-component) 를 쓴 TypeScript 다. 글은 `artifacts/lang` 에 언어마다 YAML 파일 하나로 있다. 빌드한 화면이 저장소에 (`artifacts/web/dist`) 있어서, 쓰기만 할 때는 Node 가 필요 없다. 고치려면:

```bash
git clone https://github.com/dooboostore-develop/packages.git ../dooboostore-develop/packages   # data-studio 옆에
artifacts/web/build.sh            # Node ≥ 24, pnpm
artifacts/web/build.sh --watch    # 저장할 때마다 다시 빌드
node --test tests/web/*.mjs       # Google Chrome 이 있어야 한다
```

`build.json` 에 packages 의 어느 커밋으로 빌드했는지 적혀 있고, 소스나 글이 빌드한 화면과 어긋나면 시험이 떨어진다. `<time-line>` 과 `<pick-list>` 는 packages 의 `simple-web-component-library` 에서 오고 녹화를 전혀 모른다: 고칠 일은 거기서 고친다.

녹화 이름 · 토픽 · 작업 글처럼 바깥에서 온 글은 글이나 프로퍼티로만 넣고, HTML 이나 속성에는 넣지 않는다. 서버도 `app.js` 말고는 아무것도 실행하지 못하게 하는 보안 정책 (CSP) 을 보낸다.
