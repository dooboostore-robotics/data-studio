"""Drafters: models that propose boxes for a person to correct.

Each drafter has ``detect(image, ..., classes, aliases) -> (objects, device)`` where ``image`` is an RGB PIL image
and ``objects`` are ``{"category", "variant", "bbox" (px), "visible", "visible_ratio", "score"?, "source_label"}``,
and ``health() -> dict`` for ``GET /api/health``. Built-in: Grounding DINO, YOLO (ultralytics) and an HTTP
detection server; SAM / SAM2 refines a box into a mask. Heavy libraries are imported on first use, so a drafter
that is not installed costs nothing until it is picked.
"""
