English · [한국어](editor_KO.md)

# The editor: recordings → episodes

> **Summary**: Opens recordings (srf bags, `*.mcap`) in the browser like a video editor. You cut them into episodes, say which ones worked, and export those as a LeRobot dataset. The recording itself is never written.

![A recording in the editor: the camera, the joint values, and a time line with one piece](images/editor.png)

## Start

```bash
data-studio serve --recordings ./recordings --srf ./srf --lerobot-python ./lerobot-venv/bin/python
# → http://127.0.0.1:7860/editor
```

With `run.sh`, `DATA_STUDIO_EXTRAS= ./run.sh --recordings …` leaves out the drawing models (and torch) of the labeler.

| Option | Default | Meaning |
|---|---|---|
| `--recordings` | required | Folder with recordings, also in folders below |
| `--srf` | `srf` | The `srf` program. It needs `srf bag export --format frames` |
| `--lerobot-python` | off | A Python that has LeRobot 0.7 installed. Without it everything but the export works |
| `--datasets` | `./datasets` | Where exports go |
| `--scratch` | temporary folder | Pictures unpacked for the screen: 2 GB at most, the oldest go first, and 20 GB of the disk stay free |
| `--host` · `--port` | `127.0.0.1` · `7860` | Address |

`--host 0.0.0.0` opens the page to your network. Other devices then type a 6-digit PIN, shown on the terminal that started data-studio and new at every start. It travels over plain HTTP: use it in a network you trust. The PC that runs data-studio needs no PIN.

## Cutting

A recording nobody has cut yet opens with suggested pieces: one for each time the gripper closed and opened again. They are only a suggestion. Whether a piece worked is for a person to say; until then it is **Not seen** and is not exported.

| Key | |
|---|---|
| `Space` · `↑` `↓` | play / pause · faster, slower |
| `←` `→` · with `Shift` | one picture · 5 seconds |
| `B` · `I` `O` | cut here · start here, end here (or pull an edge on the time line) |
| `T` · `Delete` | trim standing still · drop the piece |
| `Enter` · `N` | success, next · failure, next |
| `Ctrl+Z` · `Ctrl+Shift+Z` | undo · redo |

Everything is saved as you go. The recording and the time on screen are in the address, so a link opens the same place. On a phone the page shows the picture, success / failure and the time line first; **Edit** opens the cutting buttons.

Cuts are kept next to the recording, in `<recording>.studio/episodes.jsonl`, one line per piece:

```json
{"start": 4.53, "end": 12.97, "result": "success", "reviewed": true, "task": "pick up the can", "cut_by": "person"}
```

`start` and `end` are seconds on the clock of the recording. When two windows change the same recording, the second one is told and shows the saved version.

## Export for imitation learning

**Export** writes a LeRobot v3.0 dataset, `<datasets>/<name>/{train,val,test}`, and `source.json`: which recording, which seconds, which options, and what was odd about a piece. An existing name is never overwritten. From a terminal:

```bash
data-studio export --format lerobot --root ./recordings --camera camera/color/image_raw \
  --srf ./srf --lerobot-python ./lerobot-venv/bin/python --task "pick up the can"
```

| In the dataset | From | At each tick |
|---|---|---|
| `observation.images.*` | the cameras you choose | the last picture that had arrived |
| `observation.state` | `joint_states`: 4 joints, gripper | the last value that had arrived |
| `action` | `arm_joint_command`: 4 joints, gripper · `cmd_vel`: forward, turn | the last command before the next tick |

- The action is what was **commanded**, not what was measured: only the command shows how hard the gripper is meant to close.
- A joint command holds until the next one. A velocity stops counting after 0.5 s, as in the wheel controller.
- Only these topics go in. One with a `truth` part in its name is refused.
- Pieces are split by episode, in name order over all recordings: `index % 10 == 8` → val, `== 9` → test. With fewer than 9 pieces everything is train.
- Object-detection data still comes from the [labeler](../README.md#export).

Not there yet: depth pictures in the dataset, other robots than a 4-joint arm on wheels, 3D views, labeling boxes straight from a recording.

## The page

`artifacts/web` holds this page and the one of the labeler. `src` is TypeScript with [Simple Web Component](https://github.com/dooboostore-develop/packages/tree/main/%40dooboostore/simple-web-component). The texts are in `artifacts/lang`, one YAML file per language. The built pages are in the repository (`artifacts/web/dist`), so running data-studio needs no Node. To change it:

```bash
git clone https://github.com/dooboostore-develop/packages.git ../dooboostore-develop/packages   # next to data-studio
artifacts/web/build.sh            # Node ≥ 24, pnpm
artifacts/web/build.sh --watch    # builds again at every save
node --test tests/web/*.mjs       # needs Google Chrome
```

`build.json` says from which commit of packages the page was built, and a test fails when the sources or the texts and the built pages differ. `<time-line>` and `<pick-list>` come from its `simple-web-component-library` and know nothing about recordings: change them there.

Text from outside — names of recordings, topics, tasks — only goes in as text or through properties, never into HTML or attributes. The server also sends a content security policy that runs nothing but `app.js`.
