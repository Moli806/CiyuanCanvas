"""Local preview harness for the Ciyuan canvas v1.

This server is for UI review only. It fakes the Ciyuan login, wallet, model
catalog, pricing, cloud project sync, plugin library, and generation endpoints
so the built frontend can be opened without a production account.
Never deploy it or expose it outside the local network.
"""

import base64
import hashlib
import io
import json
import os
import re
import struct
import tarfile
import time
import urllib.parse
import zlib
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "apps", "web", "dist"))
DEFAULT_PLUGINS_DIR = os.path.abspath(
    os.path.join(os.path.dirname(__file__), "..", "..", "..", "ops-work", "canvas-v1-upgrade-20261201", "plugins")
)
SHOWCASE_CANVAS_DIR = os.path.abspath(
    os.path.join(os.path.dirname(__file__), "..", "..", "..", "ops-work", "jimeng-canvas-importer", "output")
)
PORT = int(os.environ.get("PREVIEW_PORT", "4173"))
QUOTA_PER_UNIT = 500000

STATIC_PREFIXES = (
    "assets/",
    "icons/",
    "brand/",
    "templates/",
    "prompt-library/",
    "plugins/",
    "agents/",
    "sponsors/",
)
STATIC_FILES = ("config.js", "logo.svg", "plugin-files-sw.js")


def make_preview_png(width=768, height=512):
    raw = bytearray()
    cx, cy = width // 2, height // 2
    for y in range(height):
        raw.append(0)
        for x in range(width):
            dx, dy = x - cx, y - cy
            distance = (dx * dx + dy * dy) ** 0.5
            ring = max(0.0, 1.0 - abs(distance - 150) / 34)
            r = int(30 + 180 * x / width + 40 * ring)
            g = int(55 + 100 * y / height + 120 * ring)
            b = int(120 + 110 * (1 - y / height) + 90 * ring)
            raw += bytes((min(255, r), min(255, g), min(255, b)))
    ihdr = struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)

    def chunk(kind, data):
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data) & 0xFFFFFFFF)

    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", zlib.compress(bytes(raw), 9)) + chunk(b"IEND", b"")


PNG_BYTES = make_preview_png()
PNG_B64 = base64.b64encode(PNG_BYTES).decode("ascii")
MP4_BYTES = b"\x00\x00\x00\x18ftypmp42\x00\x00\x00\x00mp42isom" + b"\x00" * 256

BASE_MODELS = [
    {"id": "gpt-image-2.5-flare", "capability": "image"},
    {"id": "gpt-image-2.5-sunburst", "capability": "image"},
    {"id": "gpt-image-2.6-flare", "capability": "image"},
    {"id": "gpt-image-2.6-sunburst", "capability": "image"},
    {"id": "Seedream-5.5", "capability": "image"},
    {"id": "图片超清", "capability": "image"},
    {"id": "banana-2.1", "capability": "image"},
    {
        "id": "Wan-3.0-720p",
        "capability": "video",
        "video": {
            "min_seconds": 4,
            "max_seconds": 30,
            "resolutions": ["720p"],
            "default_resolution": "720p",
            "max_images": 10,
            "max_videos": 5,
            "max_audios": 5,
            "frames": False,
        },
    },
    {
        "id": "Wan-3.0-1080p",
        "capability": "video",
        "video": {
            "min_seconds": 4,
            "max_seconds": 30,
            "resolutions": ["1080p"],
            "default_resolution": "1080p",
            "max_images": 10,
            "max_videos": 5,
            "max_audios": 5,
            "frames": False,
        },
    },
    {
        "id": "Kling-4.0",
        "capability": "video",
        "video": {
            "min_seconds": 3,
            "max_seconds": 30,
            "resolutions": ["720p", "1080p"],
            "default_resolution": "720p",
            "max_images": 10,
            "max_videos": 5,
            "max_audios": 3,
            "max_total_refs": 15,
            "needs_video_durations": True,
            "frames": False,
            "aspect_ratios": ["auto", "21:9", "16:9", "4:3", "1:1", "3:4", "9:16"],
        },
    },
    {
        "id": "Kling-4.0-fast",
        "capability": "video",
        "video": {
            "min_seconds": 1,
            "max_seconds": 30,
            "resolutions": ["720p", "1080p"],
            "default_resolution": "720p",
            "max_images": 10,
            "max_videos": 5,
            "max_audios": 3,
            "max_total_refs": 10,
            "needs_video_durations": True,
            "frames": False,
            "aspect_ratios": ["auto", "21:9", "16:9", "4:3", "1:1", "3:4", "9:16"],
        },
    },
    {
        "id": "Seedance-2.5-480p",
        "capability": "video",
        "video": {
            "min_seconds": 4,
            "max_seconds": 30,
            "resolutions": ["480p"],
            "default_resolution": "480p",
            "max_images": 30,
            "max_videos": 10,
            "max_audios": 10,
            "frames": False,
        },
    },
    {
        "id": "Seedance-2.5-720p",
        "capability": "video",
        "video": {
            "min_seconds": 4,
            "max_seconds": 30,
            "resolutions": ["720p"],
            "default_resolution": "720p",
            "max_images": 30,
            "max_videos": 10,
            "max_audios": 10,
            "frames": False,
        },
    },
    {
        "id": "Seedance-2.5-720p-one",
        "capability": "video",
        "video": {
            "min_seconds": 5,
            "max_seconds": 15,
            "resolutions": ["720p"],
            "default_resolution": "720p",
            "max_images": 9,
            "max_videos": 3,
            "max_audios": 3,
            "frames": False,
        },
    },
    {
        "id": "Seedance-2.5-视频编辑",
        "capability": "video",
        "video": {
            "min_seconds": 4,
            "max_seconds": 30,
            "resolutions": ["720p", "1080p"],
            "default_resolution": "720p",
            "max_images": 10,
            "max_videos": 1,
            "max_audios": 5,
            "min_videos": 1,
            "frames": False,
        },
    },
    {
        "id": "视频超分",
        "capability": "video",
        "video": {
            "min_seconds": 1,
            "max_seconds": 600,
            "resolutions": ["720p", "1080p", "2k", "4k"],
            "default_resolution": "1080p",
            "max_images": 0,
            "max_videos": 1,
            "max_audios": 0,
            "min_videos": 1,
            "source_video_duration": True,
            "prompt_optional": True,
            "frames": False,
        },
    },
    {
        "id": "深度动作捕捉(白模)",
        "capability": "video",
        "video": {
            "min_seconds": 1,
            "max_seconds": 30,
            "resolutions": ["480p", "720p"],
            "default_resolution": "720p",
            "max_images": 0,
            "max_videos": 1,
            "max_audios": 0,
            "min_videos": 1,
            "source_video_duration": True,
            "prompt_optional": True,
            "frames": False,
        },
    },
    {
        "id": "Seedance-2.0-720p",
        "capability": "video",
        "video": {
            "min_seconds": 4,
            "max_seconds": 15,
            "resolutions": ["720p"],
            "default_resolution": "720p",
            "max_images": 9,
            "max_videos": 3,
            "max_audios": 3,
            "frames": False,
        },
    },
    {
        "id": "Seedance-2.0-fast-720p",
        "capability": "video",
        "video": {
            "min_seconds": 4,
            "max_seconds": 15,
            "resolutions": ["720p"],
            "default_resolution": "720p",
            "max_images": 9,
            "max_videos": 3,
            "max_audios": 3,
            "frames": False,
        },
    },
    {
        "id": "MiniMax-H3",
        "capability": "video",
        "video": {
            "min_seconds": 4,
            "max_seconds": 15,
            "resolutions": ["768P"],
            "default_resolution": "768P",
            "max_images": 9,
            "max_videos": 3,
            "max_audios": 3,
            "frames": True,
        },
    },
    {"id": "gpt-6-astra", "capability": "text"},
    {"id": "glm-5.3", "capability": "text"},
    {"id": "Deepseek-v4.1-flash", "capability": "text"},
]

ICON_BY_ID = {
    "gpt-image-2.5-flare": "OpenAI",
    "gpt-image-2.5-sunburst": "OpenAI",
    "gpt-image-2.6-flare": "OpenAI",
    "gpt-image-2.6-sunburst": "OpenAI",
    "Seedream-5.5": "Doubao.Color",
    "图片超清": "Doubao.Color",
    "banana-2.1": "NanoBanana.Color",
    "Wan-3.0-720p": "Qwen.Color",
    "Wan-3.0-1080p": "Qwen.Color",
    "Kling-4.0": "Kling.Color",
    "Kling-4.0-fast": "Kling.Color",
    "Seedance-2.5-480p": "Doubao.Color",
    "Seedance-2.5-720p": "Doubao.Color",
    "Seedance-2.5-720p-one": "Doubao.Color",
    "Seedance-2.5-视频编辑": "Doubao.Color",
    "视频超分": "Doubao.Color",
    "深度动作捕捉(白模)": "Doubao.Color",
    "Seedance-2.0-720p": "Doubao.Color",
    "Seedance-2.0-fast-720p": "Doubao.Color",
    "MiniMax-H3": "Minimax.Color",
    "gpt-6-astra": "OpenAI",
    "glm-5.3": "Zhipu.Color",
    "Deepseek-v4.1-flash": "DeepSeek.Color",
}

IMAGE_SPECS = {
    "gpt-image-2.5-flare": {
        "qualities": ["auto", "low", "medium", "high", "xhigh", "max"],
        "resolutions": ["1k", "2k", "4k", "auto"],
        "ratios": ["1:1", "2:3", "3:2", "4:3", "3:4", "16:9", "9:16", "21:9", "9:21", "auto"],
        "max_count": 15,
        "supports_background": True,
    },
    "gpt-image-2.5-sunburst": {
        "qualities": ["auto", "low", "medium", "high", "xhigh", "max"],
        "resolutions": ["1k", "2k", "4k", "auto"],
        "ratios": ["1:1", "2:3", "3:2", "4:3", "3:4", "16:9", "9:16", "21:9", "9:21", "auto"],
        "max_count": 15,
        "supports_background": True,
    },
    "gpt-image-2.6-flare": {
        "qualities": ["auto", "low", "medium", "high", "xhigh", "max"],
        "resolutions": ["1k", "2k", "4k", "auto"],
        "ratios": ["1:1", "2:3", "3:2", "4:3", "3:4", "16:9", "9:16", "21:9", "9:21", "auto"],
        "max_count": 15,
        "supports_background": True,
    },
    "gpt-image-2.6-sunburst": {
        "qualities": ["auto", "low", "medium", "high", "xhigh", "max"],
        "resolutions": ["1k", "2k", "4k", "auto"],
        "ratios": ["1:1", "2:3", "3:2", "4:3", "3:4", "16:9", "9:16", "21:9", "9:21", "auto"],
        "max_count": 15,
        "supports_background": True,
    },
    "banana-2.1": {
        "resolutions": ["1k", "2k", "4k", "auto"],
        "ratios": ["1:1", "2:3", "3:2", "4:3", "3:4", "16:9", "9:16"],
        "max_count": 10,
        "supports_background": False,
    },
}

for _model in BASE_MODELS:
    _model["icon"] = ICON_BY_ID.get(_model["id"], "")
    if _model["id"] in IMAGE_SPECS:
        _model["image"] = IMAGE_SPECS[_model["id"]]

TEXT_MODELS = [
    {"name": "gpt-6-astra", "icon": "OpenAI"},
    {"name": "glm-5.3", "icon": "Zhipu.Color"},
    {"name": "Deepseek-v4.1-flash", "icon": "DeepSeek.Color"},
]

PRICING_DATA = [
    {"model_name": "gpt-image-2.5-flare", "quota_type": 1, "model_price": 0.04, "enable_groups": ["default"]},
    {"model_name": "gpt-image-2.5-sunburst", "quota_type": 1, "model_price": 0.06, "enable_groups": ["default"]},
    {"model_name": "gpt-image-2.6-flare", "quota_type": 1, "model_price": 0.05, "enable_groups": ["default"]},
    {"model_name": "gpt-image-2.6-sunburst", "quota_type": 1, "model_price": 0.08, "enable_groups": ["default"]},
    {
        "model_name": "banana-2.1",
        "quota_type": 1,
        "model_price": 0.05,
        "billing_mode": "tiered_expr",
        "billing_expr": 'u("resolution") == "4k" ? 0.12 : u("resolution") == "2k" ? 0.08 : 0.05',
        "billing_usage_schema": {"resolution": {"enum": ["1k", "2k", "4k"]}},
        "enable_groups": ["default"],
    },
    {"model_name": "Wan-3.0-720p", "quota_type": 1, "billing_mode": "tiered_expr", "billing_expr": '0.10 * u("seconds")', "enable_groups": ["default"]},
    {"model_name": "Wan-3.0-1080p", "quota_type": 1, "billing_mode": "tiered_expr", "billing_expr": '0.18 * u("seconds")', "enable_groups": ["default"]},
    {
        "model_name": "Kling-4.0",
        "quota_type": 1,
        "billing_mode": "tiered_expr",
        "billing_expr": '(u("resolution") == "1080p" ? 0.20 : 0.12) * u("seconds")',
        "billing_usage_schema": {"resolution": {"enum": ["720p", "1080p"]}},
        "enable_groups": ["default"],
    },
    {
        "model_name": "Kling-4.0-fast",
        "quota_type": 1,
        "billing_mode": "tiered_expr",
        "billing_expr": '(u("resolution") == "1080p" ? 0.14 : 0.08) * u("seconds")',
        "billing_usage_schema": {"resolution": {"enum": ["720p", "1080p"]}},
        "enable_groups": ["default"],
    },
    {"model_name": "Seedance-2.5-480p", "quota_type": 1, "billing_mode": "tiered_expr", "billing_expr": '(u("video_input") ? 0.14 : 0.07) * u("seconds")', "enable_groups": ["default"]},
    {"model_name": "Seedance-2.5-720p", "quota_type": 1, "billing_mode": "tiered_expr", "billing_expr": '(u("video_input") ? 0.24 : 0.12) * u("seconds")', "enable_groups": ["default"]},
    {"model_name": "Seedance-2.5-720p-one", "quota_type": 1, "billing_mode": "tiered_expr", "billing_expr": '0.15 * u("seconds")', "enable_groups": ["default"]},
    {"model_name": "Seedream-5.5", "quota_type": 1, "billing_mode": "tiered_expr", "billing_expr": '0.06', "enable_groups": ["default"]},
    {"model_name": "图片超清", "quota_type": 1, "billing_mode": "tiered_expr", "billing_expr": '0.08', "enable_groups": ["default"]},
    {"model_name": "Seedance-2.5-视频编辑", "quota_type": 1, "billing_mode": "tiered_expr", "billing_expr": '0.20 * u("seconds")', "enable_groups": ["default"]},
    {"model_name": "视频超分", "quota_type": 1, "billing_mode": "tiered_expr", "billing_expr": '0.05 * u("seconds")', "enable_groups": ["default"]},
    {"model_name": "深度动作捕捉(白模)", "quota_type": 1, "billing_mode": "tiered_expr", "billing_expr": '0.08 * u("seconds")', "enable_groups": ["default"]},
    {"model_name": "Seedance-2.0-720p", "quota_type": 1, "billing_mode": "tiered_expr", "billing_expr": '0.10 * u("seconds")', "enable_groups": ["default"]},
    {"model_name": "Seedance-2.0-fast-720p", "quota_type": 1, "billing_mode": "tiered_expr", "billing_expr": '0.06 * u("seconds")', "enable_groups": ["default"]},
    {"model_name": "MiniMax-H3", "quota_type": 1, "billing_mode": "tiered_expr", "billing_expr": '0.09 * u("seconds")', "enable_groups": ["default"]},
]

PREVIEW_SHOWCASE_ITEMS = [
    {
        "id": 201,
        "title": "《丑狐》第五集",
        "category": "video",
        "model_name": "Seedance-2.5-720p",
        "model_icon": "Doubao.Color",
        "description": "提示词：90年代香港志怪电影风格，丑狐来到报恩寺山门外寻找了然和尚，60节点完整分镜工作流（支持画布复刻）。",
        "asset_url": "/api/showcase/canvas-assets/chouhu-ep5/showcase-video.mp4" if os.path.exists(os.path.join(SHOWCASE_CANVAS_DIR, "chouhu-ep5", "showcase-video.mp4")) else "/canvas/templates/rooftop-chase/final-video.mp4",
        "cover_url": "/api/showcase/canvas-assets/chouhu-ep5/showcase-cover.jpg" if os.path.exists(os.path.join(SHOWCASE_CANVAS_DIR, "chouhu-ep5", "showcase-cover.jpg")) else "/canvas/templates/rooftop-chase/rooftop-scene.jpg",
        "file_bytes": os.path.getsize(os.path.join(SHOWCASE_CANVAS_DIR, "chouhu-ep5", "showcase-video.mp4")) if os.path.exists(os.path.join(SHOWCASE_CANVAS_DIR, "chouhu-ep5", "showcase-video.mp4")) else 5198640,
        "featured": True,
        "has_html": False,
        "has_canvas_template": os.path.exists(os.path.join(SHOWCASE_CANVAS_DIR, "chouhu-ep5", "template.json")),
        "created_at": 1796190000,
    },
    {
        "id": 111,
        "title": "天台高燃动作追逐短片",
        "category": "video",
        "model_name": "Seedance-2.5-720p",
        "model_icon": "Doubao.Color",
        "description": "提示词：韩国动作电影风格，冷峻女特工在雨夜摩天大楼天台脚手架之间疾驰追逐，电影广角跟拍，霓虹反光与水花飞溅。",
        "asset_url": "/canvas/templates/rooftop-chase/final-video.mp4",
        "cover_url": "/canvas/templates/rooftop-chase/rooftop-scene.jpg",
        "file_bytes": 5198640,
        "featured": True,
        "has_html": False,
        "created_at": 1796180000,
    },
    {
        "id": 110,
        "title": "冬季学院打雪仗动漫",
        "category": "video",
        "model_name": "Seedance-2.5-720p",
        "model_icon": "Doubao.Color",
        "description": "提示词：日系剧场版动画质感，冬日校园操场雪花纷飞，少年少女欢快打雪仗，逆光发丝发光，镜头环绕推进。",
        "asset_url": "/canvas/templates/rooftop-chase/final-video.mp4",
        "cover_url": "/canvas/templates/rooftop-chase/storyboard-sheet.jpg",
        "file_bytes": 5198640,
        "featured": True,
        "has_html": False,
        "created_at": 1796170000,
    },
    {
        "id": 109,
        "title": "极简未来女特工角色定妆",
        "category": "image",
        "model_name": "gpt-image-2.5-flare",
        "model_icon": "OpenAI",
        "description": "提示词：电影级写实人像，身穿黑色机能风风衣的女主角半身特写，冷调城市霓虹侧逆光，85mm 定焦浅景深。",
        "asset_url": "/canvas/templates/rooftop-chase/heroine-portrait.jpg",
        "cover_url": "/canvas/templates/rooftop-chase/heroine-portrait.jpg",
        "file_bytes": 240000,
        "featured": True,
        "has_html": False,
        "created_at": 1796160000,
    },
    {
        "id": 108,
        "title": "角色三视图设定集",
        "category": "image",
        "model_name": "Seedream-5.5",
        "model_icon": "Doubao.Color",
        "description": "提示词：专业角色三视图设定图，正面、侧面、背面全身比例一致，素雅灰白影棚底色，服装材质清晰可辨。",
        "asset_url": "/canvas/templates/rooftop-chase/heroine-three-view.jpg",
        "cover_url": "/canvas/templates/rooftop-chase/heroine-three-view.jpg",
        "file_bytes": 310000,
        "featured": False,
        "has_html": False,
        "created_at": 1796150000,
    },
    {
        "id": 107,
        "title": "高空暴雨都市氛围场景",
        "category": "image",
        "model_name": "banana-2.1",
        "model_icon": "NanoBanana.Color",
        "description": "提示词：广角电影场景概念设计，摩天楼群天台积水倒映着蓝色激光束，远景城市霓虹雾气弥漫，高动态光影。",
        "asset_url": "/canvas/templates/rooftop-chase/rooftop-scene.jpg",
        "cover_url": "/canvas/templates/rooftop-chase/rooftop-scene.jpg",
        "file_bytes": 350000,
        "featured": False,
        "has_html": False,
        "created_at": 1796140000,
    },
    {
        "id": 106,
        "title": "旧版下架模型兼容测试视频",
        "category": "video",
        "model_name": "grok-imagine-video-1.5",
        "model_icon": "Grok",
        "description": "提示词：测试已下架模型做同款时的优雅降级提示，保留完整提示词并沿用当前可用视频模型。",
        "asset_url": "/canvas/templates/rooftop-chase/final-video.mp4",
        "cover_url": "/canvas/templates/rooftop-chase/storyboard-sheet.jpg",
        "file_bytes": 5198640,
        "featured": False,
        "has_html": False,
        "created_at": 1796130000,
    },
]

STATE = {
    "is_admin": True,
    "storage": {"used_bytes": 0, "quota_bytes": 1 << 30, "asset_count": 0, "retention_days": 7, "earliest_expiry": 0},
    "projects": {},
    "deleted_projects": [],
    "assets": {},
    "asset_counter": 0,
    "plugin_registry": "",
    "plugins": {},
    "plugin_files": {},
    "seed_v020_once": False,
}


def plugin_id_from_name(name):
    raw = str(name or "").strip()
    if raw.startswith("@") and "/" in raw:
        raw = raw.split("/", 1)[1]
    if raw.startswith("canvas-plugin-"):
        raw = raw[len("canvas-plugin-") :]
    return raw


def parse_plugin_archive(tgz_bytes):
    files = {}
    with tarfile.open(fileobj=io.BytesIO(tgz_bytes), mode="r:gz") as tf:
        for member in tf.getmembers():
            if not member.isfile():
                continue
            rel = member.name.lstrip("./")
            if rel.startswith("package/"):
                rel = rel[len("package/") :]
            if not rel or ".." in rel.split("/"):
                continue
            extracted = tf.extractfile(member)
            if extracted is not None:
                files[rel] = extracted.read()
    if "package.json" not in files:
        raise ValueError("missing package.json")
    pkg_json = json.loads(files["package.json"].decode("utf-8"))
    pid = plugin_id_from_name(pkg_json.get("name"))
    meta = json.loads(files["plugin.json"].decode("utf-8")) if "plugin.json" in files else {}
    client = "dist/client.js" if "dist/client.js" in files else ("client.js" if "client.js" in files else "")
    if not pid or not client:
        raise ValueError("invalid plugin archive")
    version = str(meta.get("version") or pkg_json.get("version") or "1.0.0").strip()
    display_name = str(meta.get("name") or pid).strip()
    desc = str(meta.get("description") or pkg_json.get("description") or "")
    author = meta.get("author") or pkg_json.get("author") or ""
    if isinstance(author, dict):
        author = author.get("name") or ""
    icon = next((c for c in ("icon.svg", "icon.png", "icon.webp") if c in files), "")
    readme = next((c for c in ("GUIDE.md", "README.md") if c in files), "")
    idx_path = client + ".files.json"
    if idx_path in files:
        idx_obj = json.loads(files[idx_path].decode("utf-8"))
        files_list = list(idx_obj.get("files") or [client])
        styles_list = list(idx_obj.get("styles") or [])
    else:
        files_list = [client]
        styles_list = []
    generation = hashlib.sha256(tgz_bytes).hexdigest()[:32]
    record = {
        "package": {
            "name": pkg_json.get("name"),
            "version": version,
            "description": desc,
            "author": str(author),
            "infiniteCanvas": {
                "id": pid,
                "name": display_name,
                "client": client,
                **({"icon": icon} if icon else {}),
                **({"readme": readme} if readme else {}),
            },
        },
        "registry": "",
        "enabled": True,
        "installedAt": "2026-12-01T00:00:00Z",
        "uploaded": True,
        "clientFiles": {
            "generation": generation,
            "files": files_list,
            "styles": styles_list,
        },
    }
    return pid, record, files


def load_initial_plugins():
    STATE["plugins"].clear()
    STATE["plugin_files"].clear()
    plugins_dir = os.environ.get("PREVIEW_PLUGINS_DIR", DEFAULT_PLUGINS_DIR)
    if not os.path.isdir(plugins_dir):
        return 0
    count = 0
    for name in sorted(os.listdir(plugins_dir)):
        if not name.endswith(".tgz"):
            continue
        path = os.path.join(plugins_dir, name)
        with open(path, "rb") as handle:
            raw = handle.read()
        pid, record, files = parse_plugin_archive(raw)
        STATE["plugins"][pid] = record
        STATE["plugin_files"][(pid, record["clientFiles"]["generation"])] = files
        count += 1
    return count


def reset_state():
    STATE["is_admin"] = True
    STATE["storage"] = {"used_bytes": 0, "quota_bytes": 1 << 30, "asset_count": 0, "retention_days": 7, "earliest_expiry": 0}
    STATE["projects"].clear()
    STATE["deleted_projects"].clear()
    STATE["assets"].clear()
    STATE["asset_counter"] = 0
    STATE["plugin_registry"] = ""
    STATE["seed_v020_once"] = False
    load_initial_plugins()


def build_bootstrap():
    return {
        "success": True,
        "message": "",
        "data": {
            "user": {
                "id": 1,
                "username": "preview-user",
                "display_name": "预览用户",
                "group": "default",
                "quota": 444000000,
                "used_quota": 0,
                "is_admin": STATE["is_admin"],
            },
            "quota_per_unit": QUOTA_PER_UNIT,
            "storage": STATE["storage"],
            "models": BASE_MODELS,
            "defaults": {"image": "gpt-image-2.5-flare", "video": "Wan-3.0-720p", "text": "gpt-6-astra"},
        },
    }


def content_type_for(path):
    lower = path.lower()
    if lower.endswith(".js") or lower.endswith(".mjs"):
        return "text/javascript; charset=utf-8"
    if lower.endswith(".css"):
        return "text/css; charset=utf-8"
    if lower.endswith(".svg"):
        return "image/svg+xml"
    if lower.endswith(".png"):
        return "image/png"
    if lower.endswith(".jpg") or lower.endswith(".jpeg"):
        return "image/jpeg"
    if lower.endswith(".webp"):
        return "image/webp"
    if lower.endswith(".json"):
        return "application/json; charset=utf-8"
    if lower.endswith(".md"):
        return "text/markdown; charset=utf-8"
    return "application/octet-stream"


NOTICE = """<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>本地预览</title>
<body style="font-family:system-ui;padding:40px;line-height:1.7">
<h2>本地预览环境</h2>
<p>登录、余额、模型和生成接口都是本地模拟数据，不是词元API 生产环境。</p>
<p><a href="/canvas/">重新进入词元画布</a></p>
</body></html>"""

BADGE = """<script>
document.addEventListener("DOMContentLoaded", function () {
  var badge = document.createElement("div");
  badge.textContent = "本地预览 · 模拟词元接口";
  badge.style.cssText = "position:fixed;right:12px;bottom:12px;z-index:99999;padding:6px 10px;border-radius:8px;background:rgba(17,24,39,.82);color:#fff;font:12px/1.4 system-ui;pointer-events:none;box-shadow:0 4px 16px rgba(0,0,0,.2)";
  document.body.appendChild(badge);
});
</script>"""


SEED_V020_HTML = """<!doctype html>
<html lang="zh-CN">
<meta charset="utf-8">
<title>本地预览 · 正在初始化 v0.20 旧版数据…</title>
<body style="font-family:system-ui;padding:32px">
<p id="status">正在准备 v0.20 本地旧库数据并清空 v1 库…</p>
<script>
(function () {
  var statusEl = document.getElementById("status");
  function fail(err) {
    if (statusEl) statusEl.textContent = "初始化失败: " + (err && err.message ? err.message : String(err));
  }
  function deleteDb(name) {
    return new Promise(function (resolve) {
      var req = indexedDB.deleteDatabase(name);
      var timer = setTimeout(resolve, 600);
      req.onsuccess = function () { clearTimeout(timer); resolve(); };
      req.onerror = function () { clearTimeout(timer); resolve(); };
      req.onblocked = function () { clearTimeout(timer); resolve(); };
    });
  }
  Promise.resolve()
    .then(function () {
      localStorage.setItem("ciyuan-canvas-owner", "1");
      return Promise.all([deleteDb("infinite-canvas-v1:1"), deleteDb("infinite-canvas")]);
    })
    .then(function () {
      return new Promise(function (resolve, reject) {
        var req = indexedDB.open("infinite-canvas", 1);
        req.onupgradeneeded = function () {
          var db = req.result;
          ["app_state", "image_files", "image_previews", "media_files", "image_generation_logs", "video_generation_logs"].forEach(function (name) {
            if (!db.objectStoreNames.contains(name)) db.createObjectStore(name);
          });
        };
        req.onerror = function () { reject(req.error || new Error("open failed")); };
        req.onsuccess = function () {
          var db = req.result;
          var tx = db.transaction(["app_state"], "readwrite");
          var store = tx.objectStore("app_state");
          var payload = JSON.stringify({
            state: {
              projects: [
                {
                  id: "v020-local-test",
                  title: "本地旧版测试画布",
                  createdAt: "2026-11-20T00:00:00.000Z",
                  updatedAt: "2026-11-20T00:00:00.000Z",
                  nodes: [
                    {
                      id: "cfg-local",
                      type: "config",
                      title: "配置",
                      position: { x: 0, y: 0 },
                      width: 280,
                      height: 180,
                      metadata: { prompt: "本地v0.20迁移测试", model: "banana-2.1", status: "idle" }
                    },
                    {
                      id: "img-local",
                      type: "image",
                      title: "图节点",
                      position: { x: 340, y: 0 },
                      width: 300,
                      height: 220,
                      metadata: { status: "idle" }
                    }
                  ],
                  connections: [{ id: "c-local", fromNodeId: "cfg-local", toNodeId: "img-local" }],
                  chatSessions: []
                }
              ],
              deletedProjects: []
            }
          });
          store.put(payload, "infinite-canvas:canvas_store");
          tx.oncomplete = function () {
            db.close();
            resolve();
          };
          tx.onerror = function () { reject(tx.error || new Error("tx failed")); };
        };
      });
    })
    .then(function () {
      window.location.replace("/canvas/");
    })
    .catch(fail);
})();
</script>
</body>
</html>"""


def render_index():
    if STATE.get("seed_v020_once"):
        STATE["seed_v020_once"] = False
        return SEED_V020_HTML
    with open(os.path.join(ROOT, "index.html"), "r", encoding="utf-8") as handle:
        html = handle.read()
    return html.replace("</body>", f"{BADGE}</body>")


def parse_multipart_file(content_type, raw):
    match = re.search(r'boundary=([^;\s]+)', content_type or "")
    if not match:
        return "upload.png", raw
    boundary = match.group(1).strip('"').encode("latin-1")
    for part in raw.split(b"--" + boundary):
        if b'name="file"' not in part:
            continue
        header, _, body = part.partition(b"\r\n\r\n")
        if not _:
            continue
        if body.endswith(b"\r\n"):
            body = body[:-2]
        fn_match = re.search(rb'filename="([^"]+)"', header)
        filename = fn_match.group(1).decode("utf-8", errors="ignore") if fn_match else "upload.png"
        return filename, body
    return "upload.png", raw


class Handler(SimpleHTTPRequestHandler):
    extensions_map = {
        **SimpleHTTPRequestHandler.extensions_map,
        ".js": "text/javascript; charset=utf-8",
        ".mjs": "text/javascript; charset=utf-8",
        ".css": "text/css; charset=utf-8",
        ".json": "application/json; charset=utf-8",
        ".svg": "image/svg+xml",
        ".png": "image/png",
        ".jpg": "image/jpeg",
        ".jpeg": "image/jpeg",
        ".webp": "image/webp",
        ".mp4": "video/mp4",
    }

    def _json(self, payload, status=200):
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def _html(self, html, status=200):
        body = html.encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def _bytes(self, payload, content_type, nosniff=False, cache="public, max-age=60"):
        self.send_response(200)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(payload)))
        self.send_header("Cache-Control", cache)
        if nosniff:
            self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        self.wfile.write(payload)

    def _read_body(self):
        length = int(self.headers.get("Content-Length") or 0)
        return self.rfile.read(length) if length else b""

    def translate_path(self, path):
        url_path = urllib.parse.urlparse(path).path
        if url_path.startswith("/canvas/"):
            rel = url_path[len("/canvas/") :]
            if rel.startswith(STATIC_PREFIXES) or rel in STATIC_FILES:
                return os.path.join(ROOT, rel.replace("/", os.sep))
            return os.path.join(ROOT, "index.html")
        return os.path.join(ROOT, "index.html")

    def do_GET(self):
        parsed = urllib.parse.urlparse(self.path)
        url_path = parsed.path
        query = urllib.parse.parse_qs(parsed.query)

        if url_path == "/":
            self.send_response(302)
            self.send_header("Location", "/canvas/")
            self.end_headers()
            return
        if url_path == "/canvas":
            self.send_response(302)
            self.send_header("Location", "/canvas/")
            self.end_headers()
            return
        if url_path == "/api/canvas/bootstrap":
            self._json(build_bootstrap())
            return
        if url_path == "/api/showcase/items":
            self._json({"success": True, "message": "", "data": PREVIEW_SHOWCASE_ITEMS})
            return
        if url_path == "/api/showcase/items/201/canvas":
            tpl_path = os.path.join(SHOWCASE_CANVAS_DIR, "chouhu-ep5", "template.json")
            if not os.path.isfile(tpl_path):
                self._json({"success": False, "message": "模板不存在"}, 404)
                return
            with open(tpl_path, "r", encoding="utf-8") as fh:
                self._json({"success": True, "message": "", "data": json.load(fh)})
            return
        if url_path.startswith("/api/showcase/canvas-assets/"):
            rest = url_path[len("/api/showcase/canvas-assets/") :].strip("/")
            parts = rest.split("/", 1)
            if len(parts) != 2 or not re.match(r"^[a-z0-9][a-z0-9_-]{1,63}$", parts[0]):
                self.send_error(404)
                return
            slug, fname = parts
            if fname in ("showcase-video.mp4", "showcase-cover.jpg"):
                fpath = os.path.join(SHOWCASE_CANVAS_DIR, slug, fname)
            elif re.match(r"^[a-zA-Z0-9_-]{1,64}\.(jpg|jpeg|png|webp|gif|mp4|webm|mov|mp3)$", fname):
                fpath = os.path.join(SHOWCASE_CANVAS_DIR, slug, "assets", fname)
            else:
                self.send_error(404)
                return
            if not os.path.isfile(fpath):
                self.send_error(404)
                return
            ext = os.path.splitext(fname)[1].lower()
            ctype = self.extensions_map.get(ext, "application/octet-stream")
            total = os.path.getsize(fpath)
            range_hdr = self.headers.get("Range")
            if range_hdr and range_hdr.startswith("bytes="):
                spec = range_hdr[len("bytes=") :].split(",")[0].strip()
                start_s, _, end_s = spec.partition("-")
                start = int(start_s) if start_s else 0
                end = int(end_s) if end_s else total - 1
                end = min(end, total - 1)
                if start <= end < total:
                    length = end - start + 1
                    with open(fpath, "rb") as fh:
                        fh.seek(start)
                        chunk = fh.read(length)
                    self.send_response(206)
                    self.send_header("Content-Type", ctype)
                    self.send_header("Content-Range", f"bytes {start}-{end}/{total}")
                    self.send_header("Content-Length", str(length))
                    self.send_header("Accept-Ranges", "bytes")
                    self.end_headers()
                    self.wfile.write(chunk)
                    return
            with open(fpath, "rb") as fh:
                data = fh.read()
            self._bytes(data, ctype, nosniff=True)
            return
        if url_path == "/api/user/models/detail":
            self._json({"success": True, "message": "", "data": TEXT_MODELS})
            return
        if url_path == "/api/pricing":
            self._json({
                "success": True,
                "message": "",
                "data": PRICING_DATA,
                "group_ratio": {"default": 1},
                "auto_groups": ["default"],
            })
            return
        if url_path == "/api/canvas/storage":
            self._json({"success": True, "message": "", "data": {"storage": STATE["storage"], "assets": []}})
            return
        if url_path == "/api/canvas/plugins":
            records = list(STATE["plugins"].values())
            if not STATE["is_admin"]:
                records = [r for r in records if r.get("enabled")]
            self._json({"success": True, "message": "", "data": records})
            return
        if url_path == "/api/canvas/plugin-config":
            self._json({"success": True, "message": "", "data": {"registry": STATE["plugin_registry"]}})
            return
        if url_path.startswith("/api/canvas/plugins/") and url_path.endswith("/source"):
            pid = urllib.parse.unquote(url_path.split("/")[4])
            record = STATE["plugins"].get(pid)
            if not record:
                self._json({"success": False, "code": "PLUGIN_NOT_FOUND", "message": "插件不存在"}, 404)
                return
            gen = record["clientFiles"]["generation"]
            client_path = record["package"]["infiniteCanvas"]["client"]
            raw = STATE["plugin_files"].get((pid, gen), {}).get(client_path)
            if raw is None:
                self._json({"success": False, "code": "PLUGIN_NOT_FOUND", "message": "入口文件不存在"}, 404)
                return
            self._json({"success": True, "message": "", "data": raw.decode("utf-8")})
            return
        if url_path.startswith("/api/canvas/plugins/") and "/assets/" in url_path:
            parts = url_path.split("/")
            if len(parts) >= 7:
                pid = urllib.parse.unquote(parts[4])
                kind = parts[6]
                record = STATE["plugins"].get(pid)
                if not record:
                    self._json({"success": False, "code": "PLUGIN_NOT_FOUND", "message": "插件不存在"}, 404)
                    return
                gen = record["clientFiles"]["generation"]
                rel = record["package"]["infiniteCanvas"].get(kind)
                raw = STATE["plugin_files"].get((pid, gen), {}).get(rel or "")
                if raw is None:
                    self._json({"success": False, "code": "PLUGIN_NOT_FOUND", "message": "资源不存在"}, 404)
                    return
                if kind == "readme":
                    self._json({"success": True, "message": "", "data": raw.decode("utf-8")})
                    return
                mime = content_type_for(rel)
                encoded = base64.b64encode(raw).decode("ascii")
                self._json({"success": True, "message": "", "data": f"data:{mime};base64,{encoded}"})
                return
        if url_path.startswith("/api/canvas/plugin-files/"):
            # /api/canvas/plugin-files/<id>/<version>/<generation>/<instance>/<relPath...>
            rest = url_path[len("/api/canvas/plugin-files/") :]
            parts = rest.split("/", 4)
            if len(parts) == 5:
                pid, version, gen, _instance, rel = (urllib.parse.unquote(p) for p in parts)
                record = STATE["plugins"].get(pid)
                if record and record["package"]["version"] == version and record["clientFiles"]["generation"] == gen:
                    raw = STATE["plugin_files"].get((pid, gen), {}).get(rel)
                    if raw is not None:
                        self._bytes(raw, content_type_for(rel), nosniff=True, cache="public, max-age=31536000, immutable")
                        return
            self._json({"success": False, "code": "PLUGIN_NOT_FOUND", "message": "文件不存在"}, 404)
            return
        if url_path == "/api/canvas/projects":
            projects = [
                {
                    "id": p["id"],
                    "title": p["title"],
                    "bytes": p["bytes"],
                    "created_at": p["created_at"],
                    "updated_at": p["updated_at"],
                    "revision": p["revision"],
                }
                for p in STATE["projects"].values()
            ]
            self._json({"success": True, "message": "", "data": {"projects": projects, "deleted_projects": STATE["deleted_projects"]}})
            return
        if url_path.startswith("/api/canvas/projects/"):
            project_id = urllib.parse.unquote(url_path[len("/api/canvas/projects/") :])
            project = STATE["projects"].get(project_id)
            if not project:
                self._json({"success": False, "message": "not found"}, 404)
                return
            self._json({"success": True, "message": "", "data": project})
            return
        if url_path.startswith("/api/canvas/image-results/"):
            request_id = url_path.rsplit("/", 1)[-1]
            if request_id.startswith("img_previewfail"):
                self._json({"success": True, "message": "", "data": {"request_id": request_id, "status": "failed", "error": "upstream safety rejection (preview)", "created_at": 0, "expires_at": 0, "assets": []}})
                return
            if request_id.startswith("img_previewrunning"):
                self._json({"success": True, "message": "", "data": {"request_id": request_id, "status": "running", "created_at": 0, "expires_at": 0, "assets": []}})
                return
            if request_id.startswith("img_previewdone"):
                self._json({"success": True, "message": "", "data": {"request_id": request_id, "status": "completed", "created_at": 0, "expires_at": 0, "assets": [{"name": "0" * 32 + ".png", "url": "/canvas-assets/" + "0" * 32 + ".png"}]}})
                return
            self._json({"success": False, "message": "preview endpoint not implemented"}, 404)
            return
        if url_path.startswith("/v1/models"):
            self._json({"object": "list", "data": [{"id": item["id"], "object": "model"} for item in BASE_MODELS]})
            return
        if url_path.startswith("/v1/media/status/"):
            self._json({"task_id": "preview-task", "state": "success", "is_final": True, "progress": 100, "billing_pending": False})
            return
        if url_path.startswith("/v1/tasks/") and url_path.endswith("/artifacts/video/content"):
            self._bytes(MP4_BYTES, "video/mp4")
            return
        if url_path.startswith("/v1/tasks/") and url_path.endswith("/artifacts/image/content"):
            self._bytes(PNG_BYTES, "image/png")
            return
        if url_path.startswith("/canvas-assets/"):
            name = url_path[len("/canvas-assets/") :]
            if name in STATE["assets"]:
                self._bytes(STATE["assets"][name], content_type_for(name))
            elif name.endswith(".mp4"):
                self._bytes(MP4_BYTES, "video/mp4")
            else:
                self._bytes(PNG_BYTES, "image/png")
            return
        if url_path.startswith(("/sign-in", "/wallet", "/keys", "/docs")):
            self._html(NOTICE)
            return
        if url_path.startswith(("/api/", "/v1/")):
            self._json({"success": False, "message": "preview endpoint not implemented"}, 404)
            return
        if url_path.startswith("/canvas/"):
            rel = url_path[len("/canvas/") :]
            if not rel:
                self._html(render_index())
                return
            if rel.startswith(STATIC_PREFIXES) or rel in STATIC_FILES:
                super().do_GET()
                return
            self._html(render_index())
            return
        self._html(NOTICE)

    def do_POST(self):
        url_path = urllib.parse.urlparse(self.path).path
        raw = self._read_body()
        if url_path == "/__preview__/control":
            try:
                body = json.loads(raw.decode("utf-8"))
            except Exception:
                body = {}
            action = body.get("action")
            if action == "set_admin":
                STATE["is_admin"] = bool(body.get("is_admin"))
                self._json({"success": True, "is_admin": STATE["is_admin"]})
                return
            if action == "seed_cross_device":
                now_ts = int(time.time())
                now_iso = time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime(now_ts))
                pid = "preview-cross-device"
                doc = {
                    "schemaVersion": 1,
                    "id": pid,
                    "title": body.get("title") or "跨设备画布",
                    "createdAt": now_iso,
                    "updatedAt": now_iso,
                    "nodes": [
                        {
                            "id": "img-remote",
                            "type": "image",
                            "title": "远端参考图片",
                            "position": {"x": 120, "y": 100},
                            "width": 320,
                            "height": 240,
                            "metadata": {
                                "status": "success",
                                "content": "/canvas-assets/" + "b" * 32 + ".png",
                                "naturalWidth": 768,
                                "naturalHeight": 512,
                                "bytes": len(PNG_BYTES),
                                "mimeType": "image/png",
                            },
                        }
                    ],
                    "connections": [],
                }
                encoded = json.dumps(doc, ensure_ascii=False).encode("utf-8")
                STATE["projects"][pid] = {
                    "id": pid,
                    "title": doc["title"],
                    "bytes": len(encoded),
                    "created_at": now_ts,
                    "updated_at": now_ts,
                    "revision": 1,
                    "data": doc,
                }
                self._json({"success": True, "project": STATE["projects"][pid]})
                return
            if action == "bump_project":
                pid = body.get("id") or "preview-cross-device"
                existing = STATE["projects"].get(pid)
                if not existing:
                    self._json({"success": False, "message": "project not found"}, 404)
                    return
                now_ts = int(time.time()) + 5
                now_iso = time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime(now_ts))
                next_title = body.get("title") or "跨设备画布（远端已更新）"
                doc = dict(existing["data"])
                doc["title"] = next_title
                doc["updatedAt"] = now_iso
                encoded = json.dumps(doc, ensure_ascii=False).encode("utf-8")
                existing["title"] = next_title
                existing["bytes"] = len(encoded)
                existing["updated_at"] = now_ts
                existing["revision"] = int(existing.get("revision") or 0) + 1
                existing["data"] = doc
                self._json({"success": True, "revision": existing["revision"], "title": next_title})
                return
            if action == "seed_legacy_server":
                now_ts = int(time.time())
                now_iso = time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime(now_ts))
                pid = "preview-legacy-srv"
                doc = {
                    "id": pid,
                    "title": "云端旧版画布",
                    "createdAt": now_iso,
                    "updatedAt": now_iso,
                    "viewport": {"x": 0, "y": 0, "k": 1},
                    "nodes": [
                        {
                            "id": "cfg1",
                            "type": "config",
                            "title": "参数配置",
                            "position": {"x": 0, "y": 80},
                            "width": 280,
                            "height": 180,
                            "metadata": {"prompt": "来自云端旧版的提示词", "model": "banana-2.1", "status": "idle"},
                        },
                        {
                            "id": "img1",
                            "type": "image",
                            "title": "旧版图片节点",
                            "position": {"x": 360, "y": 80},
                            "width": 300,
                            "height": 220,
                            "metadata": {"status": "idle"},
                        },
                    ],
                    "connections": [{"id": "c1", "fromNodeId": "cfg1", "toNodeId": "img1"}],
                    "chatSessions": [],
                }
                encoded = json.dumps(doc, ensure_ascii=False).encode("utf-8")
                STATE["projects"][pid] = {
                    "id": pid,
                    "title": doc["title"],
                    "bytes": len(encoded),
                    "created_at": now_ts,
                    "updated_at": now_ts,
                    "revision": 3,
                    "data": doc,
                }
                self._json({"success": True, "project": STATE["projects"][pid]})
                return
            if action == "seed_v020_local":
                STATE["seed_v020_once"] = True
                self._json({"success": True, "seed_v020_once": True})
                return
            if action == "reset":
                reset_state()
                self._json({"success": True})
                return
            self._json({"success": False, "message": "unknown preview control action"}, 400)
            return

        if url_path.startswith("/api/user/auth/refresh"):
            self._json({"success": True, "message": "", "data": {"access_token": "preview-access", "access_expires_at": 4102444800}})
            return
        if url_path == "/api/canvas/plugin-packages/inspect":
            if not STATE["is_admin"]:
                self._json({"success": False, "code": "PLUGIN_OPERATION_FAILED", "message": "无权限"}, 403)
                return
            try:
                pid, record, _files = parse_plugin_archive(raw)
                self._json({
                    "success": True,
                    "message": "",
                    "data": {"id": pid, "name": record["package"]["infiniteCanvas"]["name"], "version": record["package"]["version"]},
                })
            except Exception as exc:
                self._json({"success": False, "code": "PLUGIN_PACKAGE_INVALID", "message": str(exc)}, 400)
            return
        if url_path == "/api/canvas/plugin-packages":
            if not STATE["is_admin"]:
                self._json({"success": False, "code": "PLUGIN_OPERATION_FAILED", "message": "无权限"}, 403)
                return
            try:
                pid, record, files = parse_plugin_archive(raw)
                prev = STATE["plugins"].get(pid)
                if prev is not None:
                    record["enabled"] = prev.get("enabled", True)
                STATE["plugins"][pid] = record
                STATE["plugin_files"][(pid, record["clientFiles"]["generation"])] = files
                self._json({"success": True, "message": "", "data": record})
            except Exception as exc:
                self._json({"success": False, "code": "PLUGIN_PACKAGE_INVALID", "message": str(exc)}, 400)
            return
        if url_path.startswith("/v1/media/generate"):
            try:
                body = json.loads(raw.decode("utf-8"))
            except Exception:
                body = {}
            print("media generate:", json.dumps(body, ensure_ascii=False), flush=True)
            self._json({"code": 200, "msg": "success", "data": {"task_id": "preview-task"}})
            return
        if url_path.startswith("/v1/images/generations"):
            try:
                body = json.loads(raw.decode("utf-8"))
            except Exception:
                body = {}
            count = int(body.get("n") or 1)
            print("image generate reqid=%s:" % (self.headers.get("X-Ciyuan-Request-Id") or "-"), json.dumps(body, ensure_ascii=False), flush=True)
            self._json({"created": 0, "data": [{"b64_json": PNG_B64} for _ in range(max(1, min(count, 10)))]})
            return
        if url_path.startswith("/v1/images/edits"):
            print("image edit:", self.headers.get("Content-Type", ""), flush=True)
            self._json({"created": 0, "data": [{"b64_json": PNG_B64}]})
            return
        if url_path == "/api/canvas/assets/cleanup":
            self._json({"success": True, "message": "", "data": {"deleted": 0, "freed": 0, "storage": STATE["storage"]}})
            return
        if url_path == "/api/canvas/assets":
            filename, payload = parse_multipart_file(self.headers.get("Content-Type"), raw)
            ext = os.path.splitext(filename)[1].lower() or ".png"
            if ext not in (".png", ".jpg", ".jpeg", ".webp", ".gif", ".mp4", ".webm", ".mov", ".mp3", ".wav", ".m4a", ".ogg"):
                ext = ".png"
            STATE["asset_counter"] += 1
            asset_name = f"{STATE['asset_counter']:032x}{ext}"
            STATE["assets"][asset_name] = payload or PNG_BYTES
            STATE["storage"]["asset_count"] = len(STATE["assets"])
            STATE["storage"]["used_bytes"] = sum(len(v) for v in STATE["assets"].values())
            self._json({"success": True, "message": "", "data": {"path": f"/canvas-assets/{asset_name}"}})
            return
        if url_path.startswith("/api/user/auth/logout"):
            self._json({"success": True, "message": ""})
            return
        self._json({"success": False, "message": "preview endpoint not implemented"}, 404)

    def do_PUT(self):
        url_path = urllib.parse.urlparse(self.path).path
        raw = self._read_body()
        if url_path == "/api/canvas/settings":
            try:
                body = json.loads(raw.decode("utf-8"))
            except Exception:
                body = {}
            STATE["storage"]["retention_days"] = int(body.get("retention_days") or 7)
            self._json({"success": True, "message": "", "data": STATE["storage"]})
            return
        if url_path == "/api/canvas/plugin-config":
            if not STATE["is_admin"]:
                self._json({"success": False, "code": "PLUGIN_OPERATION_FAILED", "message": "无权限"}, 403)
                return
            try:
                body = json.loads(raw.decode("utf-8"))
            except Exception:
                body = {}
            STATE["plugin_registry"] = str(body.get("registry") or "").strip()
            self._json({"success": True, "message": "", "data": {"registry": STATE["plugin_registry"]}})
            return
        if url_path.startswith("/api/canvas/plugins/") and url_path.endswith("/enabled"):
            if not STATE["is_admin"]:
                self._json({"success": False, "code": "PLUGIN_OPERATION_FAILED", "message": "无权限"}, 403)
                return
            pid = urllib.parse.unquote(url_path.split("/")[4])
            record = STATE["plugins"].get(pid)
            if not record:
                self._json({"success": False, "code": "PLUGIN_NOT_FOUND", "message": "插件不存在"}, 404)
                return
            try:
                body = json.loads(raw.decode("utf-8"))
            except Exception:
                body = {}
            record["enabled"] = bool(body.get("enabled"))
            self._json({"success": True, "message": "", "data": record})
            return
        if url_path.startswith("/api/canvas/projects/"):
            project_id = urllib.parse.unquote(url_path[len("/api/canvas/projects/") :])
            if any(d["id"] == project_id for d in STATE["deleted_projects"]):
                self._json({"success": False, "message": "project deleted"}, 410)
                return
            try:
                project = json.loads(raw.decode("utf-8"))
            except Exception:
                project = None
            base_header = self.headers.get("X-Canvas-Base-Revision")
            base_rev = int(base_header) if base_header and base_header.isdigit() else 0
            existing = STATE["projects"].get(project_id)
            current_rev = int(existing["revision"]) if existing else 0
            if existing and base_rev > 0 and base_rev != current_rev:
                self._json({"success": False, "message": "conflict"}, 409)
                return
            next_rev = current_rev + 1
            now_ts = int(time.time())
            if isinstance(project, dict):
                STATE["projects"][project_id] = {
                    "id": project_id,
                    "title": project.get("title", ""),
                    "bytes": len(raw),
                    "created_at": existing["created_at"] if existing else now_ts,
                    "updated_at": now_ts,
                    "revision": next_rev,
                    "data": project,
                }
            self._json({"success": True, "message": "", "data": {"id": project_id, "bytes": len(raw), "saved_at": now_ts, "revision": next_rev}})
            return
        self._json({"success": False, "message": "preview endpoint not implemented"}, 404)

    def do_DELETE(self):
        url_path = urllib.parse.urlparse(self.path).path
        if url_path.startswith("/api/canvas/projects/"):
            project_id = urllib.parse.unquote(url_path[len("/api/canvas/projects/") :])
            STATE["projects"].pop(project_id, None)
            if not any(d["id"] == project_id for d in STATE["deleted_projects"]):
                STATE["deleted_projects"].append({"id": project_id, "deleted_at": int(time.time())})
            self._json({"success": True, "message": "", "data": None})
            return
        if url_path.startswith("/api/canvas/plugins/"):
            if not STATE["is_admin"]:
                self._json({"success": False, "code": "PLUGIN_OPERATION_FAILED", "message": "无权限"}, 403)
                return
            pid = urllib.parse.unquote(url_path[len("/api/canvas/plugins/") :])
            if pid not in STATE["plugins"]:
                self._json({"success": False, "code": "PLUGIN_NOT_FOUND", "message": "插件不存在"}, 404)
                return
            STATE["plugins"].pop(pid, None)
            self._json({"success": True, "message": "", "data": None})
            return
        if url_path.startswith("/api/canvas/assets/"):
            name = url_path.rsplit("/", 1)[-1]
            STATE["assets"].pop(name, None)
            STATE["storage"]["asset_count"] = len(STATE["assets"])
            STATE["storage"]["used_bytes"] = sum(len(v) for v in STATE["assets"].values())
            self._json({"success": True, "message": "", "data": {"deleted": name}})
            return
        self._json({"success": False, "message": "preview endpoint not implemented"}, 404)

    def log_message(self, fmt, *args):
        pass


if __name__ == "__main__":
    loaded = load_initial_plugins()
    server = ThreadingHTTPServer(("127.0.0.1", PORT), Handler)
    print(f"preview: http://127.0.0.1:{PORT}/canvas/ (loaded {loaded} plugins)", flush=True)
    server.serve_forever()
