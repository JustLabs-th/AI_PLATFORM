"""Detect a person manually interacting with a stacked pallet.

Expected Workflow model tool keys:
  pallet_detector: primary detect model
  person_pose: secondary COCO-17 pose model
"""

import time


PALLET_MODEL = "pallet_detector"
POSE_MODEL = "person_pose"
PALLET_CLASS = "stacked_pallet"
WRIST_KEYPOINTS = (9, 10)  # COCO-17 left/right wrist
KEYPOINT_CONFIDENCE = 0.35
PALLET_MARGIN = 0.08
REQUIRED_SAMPLES = 3
COOLDOWN_SEC = 20.0
MAX_TRACKS = 256

_contacts = {}
_last_alert = {}


def _expanded_bbox(bbox, margin):
    x, y, width, height = bbox
    return (
        max(0.0, x - margin),
        max(0.0, y - margin),
        min(1.0, x + width + margin),
        min(1.0, y + height + margin),
    )


def _inside(point, bounds):
    return (
        point.get("confidence", 0.0) >= KEYPOINT_CONFIDENCE
        and bounds[0] <= point.get("x", -1.0) <= bounds[2]
        and bounds[1] <= point.get("y", -1.0) <= bounds[3]
    )


def _person_touches_pallet(person, pallet):
    keypoints = person.get("keypoints", [])
    bounds = _expanded_bbox(pallet["bbox"], PALLET_MARGIN)
    return any(index < len(keypoints) and _inside(keypoints[index], bounds) for index in WRIST_KEYPOINTS)


def _prune(now):
    if len(_contacts) <= MAX_TRACKS:
        return
    oldest = sorted(_contacts, key=lambda key: _contacts[key]["seen_at"])
    for key in oldest[: len(_contacts) - MAX_TRACKS]:
        _contacts.pop(key, None)
        _last_alert.pop(key, None)


def main(event):
    models = event.get("models", {})
    detector = models.get(PALLET_MODEL, {})
    pose = models.get(POSE_MODEL, {})
    pallets = [
        item for item in detector.get("objects", [])
        if item.get("class_name") == PALLET_CLASS
    ]
    people = pose.get("people", [])
    if not pallets or not people:
        return None

    now = time.monotonic()
    camera_key = event.camera_key
    for pallet in pallets:
        track_id = pallet.get("track_id")
        if track_id is None:
            continue
        key = (camera_key, int(track_id))
        touching = any(_person_touches_pallet(person, pallet) for person in people)
        state = _contacts.setdefault(key, {"samples": 0, "seen_at": now})
        state["samples"] = state["samples"] + 1 if touching else 0
        state["seen_at"] = now
        if state["samples"] < REQUIRED_SAMPLES:
            continue
        if now - _last_alert.get(key, -COOLDOWN_SEC) < COOLDOWN_SEC:
            continue

        _last_alert[key] = now
        state["samples"] = 0
        _prune(now)
        payload = event.to_dict()
        payload.update({
            "message": "ตรวจพบบุคคลสัมผัสหรือเคลื่อนย้ายพาเลทซ้อน",
            "rule": "stacked_pallet_manual_interaction",
            "pallet_track_id": track_id,
        })
        return EventLog(
            payload=payload,
            evidence=Evidence(
                snapshot=True,
                object_crop=False,
                video_before_sec=5,
                video_after_sec=5,
            ),
        )

    _prune(now)
    return None
