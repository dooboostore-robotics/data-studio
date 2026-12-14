"""Label geometry: boxes, polygons, orientation, cleanup of drafts, static boxes and 3D face markers.

Boxes are original-image pixels ``[x0, y0, x1, y1]``. ``axis_deg`` is the long axis on screen, measured from +x
toward +y (down), in ``(-90, 90]``; ``null`` when the object is upright or unknown.
"""
from __future__ import annotations

import math
import re
from dataclasses import dataclass


def clamp_box(bbox, width: int, height: int):
    if not isinstance(bbox, (list, tuple)) or len(bbox) != 4:
        return None
    try:
        x0, y0, x1, y1 = (float(value) for value in bbox)
    except (TypeError, ValueError):
        return None
    if not all(math.isfinite(v) for v in (x0, y0, x1, y1)):
        return None
    x0, x1 = sorted((x0, x1))
    y0, y1 = sorted((y0, y1))
    x0 = max(0.0, min(float(width), x0))
    x1 = max(0.0, min(float(width), x1))
    y0 = max(0.0, min(float(height), y0))
    y1 = max(0.0, min(float(height), y1))
    if x1 - x0 < 2 or y1 - y0 < 2:
        return None
    return [round(x0, 1), round(y0, 1), round(x1, 1), round(y1, 1)]


def norm_axis(deg: float) -> float:
    """An axis (no front/back) → degrees in (-90, 90]."""
    deg = float(deg) % 180.0
    return round(deg - 180.0 if deg > 90.0 else deg, 1)


def clamp_polygon(points, width: int, height: int):
    """[[x,y],...] (3+ finite points) → the polygon clipped to the image (1 decimal), else None."""
    if not isinstance(points, list) or len(points) < 3:
        return None
    out = []
    for p in points:
        if not (isinstance(p, (list, tuple)) and len(p) == 2
                and all(isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v) for v in p)):
            return None
        out.append([round(max(0.0, min(float(width), float(p[0]))), 1), round(max(0.0, min(float(height), float(p[1]))), 1)])
    return out


FACES = ("front", "back", "left", "right", "top", "bottom")


def normalize_objects(objects, classes: list[str], width: int, height: int) -> list[dict]:
    """Objects sent by the UI → the stored form. Unknown classes become the first class; bad boxes are dropped."""
    out = []
    for item in objects if isinstance(objects, list) else []:
        if not isinstance(item, dict):
            continue
        variant = item.get("variant")
        if not isinstance(variant, str) or variant not in classes:
            variant = classes[0]
        bbox = clamp_box(item.get("bbox"), width, height)
        if bbox is None:
            continue
        axis = item.get("axis_deg")
        axis = norm_axis(axis) if isinstance(axis, (int, float)) and not isinstance(axis, bool) and math.isfinite(axis) else None
        direction = item.get("direction")
        if direction not in ("U", "D", "L", "R"):
            direction = None
        manual = {}
        for field in ("face_front_deg", "face_top_deg", "axis_len_px"):
            value = item.get(field)
            if isinstance(value, (int, float)) and math.isfinite(value):
                manual[field] = float(value)
        hidden = item.get("face_hidden")  # faces a person marked as not visible
        if isinstance(hidden, list):
            manual["face_hidden"] = [n for n in dict.fromkeys(hidden) if n in FACES]
        face_vec = item.get("face_vec")  # hand-set face frame {front, left, top: [dx, dy]} in original px
        if isinstance(face_vec, dict) and all(
            isinstance(face_vec.get(k), (list, tuple)) and len(face_vec[k]) == 2
            and all(isinstance(v, (int, float)) and math.isfinite(v) for v in face_vec[k])
            for k in ("front", "left", "top")
        ):
            manual["face_vec"] = {k: [float(face_vec[k][0]), float(face_vec[k][1])] for k in ("front", "left", "top")}
        polygon = clamp_polygon(item.get("polygon"), width, height)
        try:
            ratio = float(item.get("visible_ratio", 1.0) or 1.0)
        except (TypeError, ValueError):
            ratio = 1.0
        out.append({
            "category": variant.split("/", 1)[0],
            "variant": variant,
            "bbox": bbox,
            "visible": bool(item.get("visible", True)),
            "visible_ratio": ratio,
            **({"score": round(float(item["score"]), 4)} if isinstance(item.get("score"), (int, float)) else {}),
            "lying": bool(item.get("lying", False)),
            "axis_deg": axis,
            **({"polygon": polygon} if polygon else {}),
            **({"direction": direction} if direction else {}),
            **manual,
        })
    return out


def iou(a, b) -> float:
    x0, y0 = max(a[0], b[0]), max(a[1], b[1])
    x1, y1 = min(a[2], b[2]), min(a[3], b[3])
    inter = max(0.0, x1 - x0) * max(0.0, y1 - y0)
    union = box_area(a) + box_area(b) - inter
    return inter / union if union > 0 else 0.0


def box_area(bbox) -> float:
    return max(0.0, bbox[2] - bbox[0]) * max(0.0, bbox[3] - bbox[1])


def dedupe_objects(objects: list[dict], threshold: float = 0.75) -> list[dict]:
    """Nearly identical boxes (any class — the same object) → keep the highest score."""
    kept: list[dict] = []
    for item in sorted(objects, key=lambda o: o.get("score", 0.0), reverse=True):
        if not any(iou(item["bbox"], other["bbox"]) > threshold for other in kept):
            kept.append(item)
    kept.sort(key=lambda o: (o["bbox"][1], o["bbox"][0]))
    return kept


def contains_box(outer, inner) -> bool:
    """Does ``outer`` (the larger one) cover at least 80 % of ``inner``?"""
    x0, y0 = max(outer[0], inner[0]), max(outer[1], inner[1])
    x1, y1 = min(outer[2], inner[2]), min(outer[3], inner[3])
    inter = max(0.0, x1 - x0) * max(0.0, y1 - y0)
    inner_area, outer_area = box_area(inner), box_area(outer)
    if inner_area <= 0 or outer_area <= inner_area * 1.05:
        return False
    return inter / inner_area >= 0.8


def _tokens(text: str) -> list[str]:
    return [t.strip().lower() for t in re.split(r"[,;]", text or "") if t.strip()]


def filter_objects(objects: list[dict], exclude: str = "", nested: bool = True, include: str = "") -> list[dict]:
    """Cleanup after drafting. ``include`` / ``exclude``: comma-separated substrings matched against
    variant · category · the drafter's own label. ``nested``: when a big box encloses a smaller one, drop the big one."""
    def haystack(obj: dict) -> str:
        return " ".join(str(obj.get(k, "")) for k in ("variant", "category", "source_label")).lower()

    keep = _tokens(include)
    if keep:
        objects = [o for o in objects if any(t in haystack(o) for t in keep)]
    drop = _tokens(exclude)
    if drop:
        objects = [o for o in objects if not any(t in haystack(o) for t in drop)]
    if nested:
        kept: list[dict] = []
        for obj in sorted(objects, key=lambda o: box_area(o["bbox"])):
            if not any(contains_box(obj["bbox"], other["bbox"]) for other in kept):
                kept.append(obj)
        objects = kept
    objects.sort(key=lambda o: (o["bbox"][1], o["bbox"][0]))
    return objects


@dataclass(frozen=True)
class StaticBox:
    """Something that is always in the same place in the image (e.g. a gripper under a wrist camera).

    Spec: ``LABEL:x0,y0,x1,y1[@MATCH]`` — normalized 0..1 coordinates; ``MATCH`` is a substring of the image key
    (e.g. ``/rs_color/``) and limits the box to those images. When drafting such an image, drafted boxes that sit
    mostly inside the region and reach its bottom edge are dropped (false positives on the static thing), and one
    fixed box with ``LABEL`` is added.
    """
    label: str
    box: tuple[float, float, float, float]
    match: str = ""

    @classmethod
    def parse(cls, spec: str) -> "StaticBox":
        label, sep, rest = spec.rpartition(":")
        coords, _, match = rest.partition("@")
        try:
            box = tuple(float(v) for v in coords.split(","))
        except ValueError:
            box = ()
        if not sep or not label or len(box) != 4 or not all(0.0 <= v <= 1.0 for v in box) or box[0] >= box[2] or box[1] >= box[3]:
            raise ValueError(f"bad static box {spec!r} — expected LABEL:x0,y0,x1,y1[@MATCH] with 0..1 coordinates")
        return cls(label, box, match)  # type: ignore[arg-type]

    def applies(self, key: str) -> bool:
        return self.match in key

    def pixels(self, width: int, height: int) -> list[float]:
        x0, y0, x1, y1 = self.box
        return [round(x0 * width, 1), round(y0 * height, 1), round(x1 * width, 1), round(y1 * height, 1)]

    def covers(self, bbox, width: int, height: int) -> bool:
        gx0, gy0, gx1, gy1 = self.pixels(width, height)
        inter = max(0.0, min(bbox[2], gx1) - max(bbox[0], gx0)) * max(0.0, min(bbox[3], gy1) - max(bbox[1], gy0))
        return box_area(bbox) > 0 and inter / box_area(bbox) >= 0.6 and bbox[3] >= gy1 - 0.05 * height

    def to_json(self) -> dict:
        return {"label": self.label, "box": list(self.box), "match": self.match}


def apply_static_boxes(objects: list[dict], statics: list[StaticBox], key: str, width: int, height: int,
                       add: bool) -> list[dict]:
    for static in (s for s in statics if s.applies(key)):
        objects = [o for o in objects if o.get("variant") == static.label or not static.covers(o["bbox"], width, height)]
        if add and not any(o.get("variant") == static.label for o in objects):
            objects.append({"category": static.label.split("/", 1)[0], "variant": static.label,
                            "bbox": static.pixels(width, height), "visible": True, "visible_ratio": 1.0,
                            "score": 1.0, "source_label": "static"})
    return objects


def mask_axis(mask) -> dict | None:
    """PCA of a mask's pixels → {"lying", "axis_deg", "elongation"}; None when there are too few pixels."""
    import numpy as np
    ys, xs = np.nonzero(np.asarray(mask) > 0.5)
    if len(xs) < 20:
        return None
    values, vectors = np.linalg.eigh(np.cov(np.stack([xs, ys]).astype(np.float64)))  # ascending
    elongation = float(np.sqrt(values[1] / max(values[0], 1e-9)))
    if elongation < ELONGATION_LYING:
        return {"lying": False, "axis_deg": None, "elongation": round(elongation, 2)}
    vx, vy = vectors[:, 1]
    return {"lying": True, "axis_deg": norm_axis(np.degrees(np.arctan2(vy, vx))), "elongation": round(elongation, 2)}


ELONGATION_LYING = 1.6  # long/short axis (std ratio) of a mask at or above which the object counts as lying


def mask_polygon(mask, max_points: int = 80) -> list[list[float]] | None:
    """Outer contour of a mask's largest blob → [[x,y],...] in original px, at most ``max_points`` points."""
    import cv2
    import numpy as np
    contours = cv2.findContours((np.asarray(mask) > 0.5).astype(np.uint8), cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)[0]
    if not contours:
        return None
    contour = max(contours, key=cv2.contourArea)
    eps = max(0.7, 0.002 * cv2.arcLength(contour, True))
    poly = cv2.approxPolyDP(contour, eps, True)
    while len(poly) > max_points:
        eps *= 1.5
        poly = cv2.approxPolyDP(contour, eps, True)
    return [[float(x), float(y)] for x, y in poly.reshape(-1, 2)] if len(poly) >= 3 else None


# --- 3D face markers (sessions whose labels carry a camera and object poses, e.g. from a simulator) ---

def _project(cam: dict, point):
    """World point → original image pixel. ``cam``: fx · fy · cx · cy · world_from_optical {t, r (3x3 row-major)}."""
    t = cam["world_from_optical"]["t"]
    r = cam["world_from_optical"]["r"]
    p = (point[0] - t[0], point[1] - t[1], point[2] - t[2])
    q = [r[0] * p[0] + r[3] * p[1] + r[6] * p[2],
         r[1] * p[0] + r[4] * p[1] + r[7] * p[2],
         r[2] * p[0] + r[5] * p[1] + r[8] * p[2]]  # Rᵀp
    if q[2] <= 0.02:
        return None
    return cam["fx"] * q[0] / q[2] + cam["cx"], cam["fy"] * q[1] / q[2] + cam["cy"]


def _world_from_camera(cam: dict, q):
    r = cam["world_from_optical"]["r"]
    t = cam["world_from_optical"]["t"]
    return (r[0] * q[0] + r[1] * q[1] + r[2] * q[2] + t[0],
            r[3] * q[0] + r[4] * q[1] + r[5] * q[2] + t[1],
            r[6] * q[0] + r[7] * q[1] + r[8] * q[2] + t[2])


def _object_frame(obj: dict):
    """Object-local (front, left, top) world unit vectors.
    Lying: top = long axis (+), front = printed side, from yaw · roll (body = yaw * Ry(90°) * Rz(roll)).
    Upright: top = world +z, front = +yaw."""
    yaw = float(obj.get("yaw", 0.0))
    c, s = math.cos(yaw), math.sin(yaw)
    if obj.get("lying"):
        roll = float(obj.get("roll") or 0.0)
        cr, sr = math.cos(roll), math.sin(roll)
        return (-sr * s, sr * c, -cr), (-cr * s, cr * c, sr), (c, s, 0.0)
    return (c, s, 0.0), (-s, c, 0.0), (0.0, 0.0, 1.0)


def face_markers(cam: dict, obj: dict) -> dict | None:
    """Screen direction and visibility of an object's front/back/left/right/top/bottom faces."""
    world, yaw = obj.get("world"), obj.get("yaw")
    if not isinstance(world, (list, tuple)) or len(world) < 2 or not isinstance(yaw, (int, float)):
        return None
    try:
        camera_xyz = obj.get("camera_xyz")
        if isinstance(camera_xyz, (list, tuple)) and len(camera_xyz) == 3 and camera_xyz[2] > 0:
            center = _world_from_camera(cam, camera_xyz)  # exact object center in optical coordinates
        else:
            center = (float(world[0]), float(world[1]), float(world[2] if len(world) > 2 else 0.0) + 0.04)
        center_screen = _project(cam, center)
        if center_screen is None:
            return None
        f, l, t = _object_frame(obj)
        dirs = {"front": f, "back": tuple(-v for v in f), "left": l, "right": tuple(-v for v in l),
                "top": t, "bottom": tuple(-v for v in t)}
        cam_pos = cam["world_from_optical"]["t"]
        view = (cam_pos[0] - center[0], cam_pos[1] - center[1], cam_pos[2] - center[2])
        faces = {}
        for name, d in dirs.items():
            distance = 0.05 if name in ("top", "bottom") else 0.07
            screen = _project(cam, (center[0] + d[0] * distance, center[1] + d[1] * distance, center[2] + d[2] * distance))
            if screen is None:
                continue
            visible = d[0] * view[0] + d[1] * view[1] + d[2] * view[2] > 0.0
            dx, dy = screen[0] - center_screen[0], screen[1] - center_screen[1]
            if math.hypot(dx, dy) < 1.5:  # along the line of sight: the UI draws a badge
                faces[name] = {"visible": bool(visible)}
            else:
                faces[name] = {"dx": round(dx, 1), "dy": round(dy, 1), "visible": bool(visible)}
        return {"center": {"x": round(center_screen[0], 1), "y": round(center_screen[1], 1)}, "faces": faces}
    except (KeyError, TypeError, ValueError, IndexError):
        return None


def attach_faces(row: dict) -> None:
    """Add ``faces`` to each object of a label row that has a ``camera`` (display only, never written)."""
    cam = row.get("camera")
    if not isinstance(cam, dict):
        return
    for obj in row.get("objects", []):
        if isinstance(obj, dict):
            markers = face_markers(cam, obj)
            if markers:
                obj["faces"] = markers
