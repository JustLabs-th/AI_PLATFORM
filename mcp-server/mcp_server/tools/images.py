"""Images & annotations — mirrors frontend-v2's `lib/imagesApi.ts`. Uploading a new image or
reading raw image bytes needs a binary payload/response an MCP tool call can't carry naturally, so
those two are not exposed — everything here is metadata/JSON only."""

from __future__ import annotations

from ..app import mcp
from ..client import call


@mcp.tool
def list_images(dataset_id: str, offset: int = 0) -> dict:
    """List an image dataset's images (metadata only — filename, size, annotation_count), paginated
    24 at a time. Returns {images, total}."""
    result = call("GET", f"/datasets/{dataset_id}/images", params={"limit": 24, "offset": offset})
    if not isinstance(result, dict) or "error" in result:
        return result
    return {"images": result.get("data", []), "total": result.get("total", 0)}


@mcp.tool
def delete_image(image_id: str) -> dict:
    """Delete an image file and every annotation on it. This cannot be undone."""
    result = call("DELETE", f"/images/{image_id}")
    return result if result is not None else {"deleted": image_id}


@mcp.tool
def get_image_annotations(image_id: str) -> list[dict]:
    """List the bounding-box annotations on one image. `bbox` is normalized 0-1, YOLO convention
    (x/y is the box CENTRE, not top-left)."""
    return call("GET", f"/images/{image_id}/annotations")


@mcp.tool
def save_image_annotations(image_id: str, annotations: list[dict]) -> list[dict]:
    """Replace EVERY annotation on an image with this exact list — this is a full replace, not an
    append. Always pass the complete current set (including unchanged boxes); omitting one deletes
    it. Each item: {"label_id": str | None, "bbox": {"x": float, "y": float, "w": float, "h":
    float}} with bbox normalized 0-1 and x/y as the box CENTRE."""
    return call(
        "PUT",
        f"/images/{image_id}/annotations",
        json={"annotations": [{**a, "source": "manual"} for a in annotations]},
    )
