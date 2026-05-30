---
name: ai-recolor
description: Submit and manage AI garment recolor jobs for product images. Use when an Agent needs to read a garment color TXT file, protect clothing structure during recoloring, submit one or more product images to the AI recolor MCP, track progress, retry or cancel failures, and download the final ZIP result.
---

# AI 商品改色

## Overview

Use the AI recolor MCP to process product images without bypassing the existing service. Keep color recognition, garment protection, recolor intent, and job execution as explicit steps.

Read [references/api-guide.md](references/api-guide.md) when preparing tool arguments or diagnosing a failed request.

## Workflow

### 1. Confirm inputs

- Require one or more product image absolute paths.
- Require one color TXT file absolute path.
- Ask for a product ID when the user needs results grouped by SKU or project name.
- Use `engine="comfyui"` unless the user explicitly requests a cloud model.

### 2. Recognize colors

Read the color TXT file before submitting the task. Confirm:

- The garment name is present after `GARMENT:`.
- A `COLORS` section exists.
- Each required color has a name and six-digit HEX value.

If the file is incomplete, explain the missing item and stop before submission.

### 3. Apply garment protection intent

Use the garment name to understand what must remain unchanged:

- For tops, protect neckline, collar, seams, stitching, hems, cuffs, folds, fabric texture, and silhouette.
- For bottoms, protect waistband, fly, seams, stitching, hems, pleats, pockets, folds, fabric texture, and silhouette.
- For dresses, protect neckline, straps, seams, stitching, hems, folds, fringe, sequins, fabric texture, and silhouette.

Always preserve the model, face, skin, hair, pose, background, camera angle, lighting, material texture, and non-target clothing.

The existing service already owns the production prompt templates. Do not construct a replacement prompt unless the user explicitly asks for a custom prompt.

### 4. Submit recolor work

Call `submit_recolor_job` with:

- `image_paths`
- `colors_file_path`
- `product_id` when available
- `engine`
- `api_model` only when using a cloud API engine

Return the received `job_id` to the user.

### 5. Track progress

Call `get_recolor_job` with the `job_id`.

- For `queued` or `running`, report current progress and wait before checking again.
- For `completed`, continue to download.
- For `completed_with_errors`, summarize failed combinations and ask whether to retry.
- For `failed`, report the error and use `retry_recolor_job` only after confirming inputs or service availability.
- For `cancelled`, submit again or retry only when the user requests it.

Use `cancel_recolor_job` when the user asks to stop a queued or running task.

### 6. Download results

Call `download_recolor_result` with an absolute ZIP output path. Keep `overwrite=false` unless the user explicitly allows replacement.

Report the final saved path and whether any image-color combinations failed.

## Guardrails

- Do not modify the existing FastAPI service, ComfyUI workflow JSON, or prompt templates while executing this Skill.
- Do not submit work when the image paths or color file path are missing.
- Do not assume a cloud model. Use the local ComfyUI engine by default.
- Do not overwrite an existing result ZIP without explicit permission.
