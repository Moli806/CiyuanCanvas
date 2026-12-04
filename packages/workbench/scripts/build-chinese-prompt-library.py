#!/usr/bin/env python3
"""Build a unified, Chinese-only, thumbnail-cached prompt catalog for Ciyuan Canvas."""

from __future__ import annotations

import hashlib
import json
import os
import re
import subprocess
import tempfile
import threading
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path
from typing import Any
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

WORKBENCH_DIR = Path(__file__).resolve().parent.parent
OUT_DIR = WORKBENCH_DIR / "public" / "prompt-library"
THUMBS_DIR = OUT_DIR / "thumbs"

YUKKCAT_REV = "e9b9473cfeb32b75109a486b9915b151558dfc5b"
USER_AGENT = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"

CATEGORIES = [
    "站内精选",
    "视频与分镜",
    "人像与角色",
    "摄影与写实",
    "海报与平面",
    "电商与产品",
    "插画与动漫",
    "场景与建筑",
    "信息图与 UI",
    "音乐与文案",
]

ALLOWED_TAGS = [
    "官方预设",
    "写实人像",
    "电影质感",
    "角色设定",
    "国风古韵",
    "短剧分镜",
    "运镜特效",
    "电商主图",
    "产品棚拍",
    "品牌海报",
    "商业广告",
    "日系动漫",
    "3D手办",
    "赛博科幻",
    "美食摄影",
    "穿搭时尚",
    "建筑空间",
    "信息图",
    "界面设计",
    "表情包",
    "微缩景观",
    "复古胶片",
    "音乐编曲",
    "文案脚本",
]

LICENSE_URLS = {
    "LICENSE-Benyshen-MIT.txt": "https://cdn.jsdelivr.net/gh/benyshen/awesome-image-prompts@main/LICENSE",
    "LICENSE-AtlasCloudAI-CC-BY-4.0.txt": "https://cdn.jsdelivr.net/gh/AtlasCloudAI/awesome-seedance-2.5-prompts-skills@main/LICENSE",
}

TAG_RULES: list[tuple[str, tuple[str, ...]]] = [
    ("写实人像", ("人像", "肖像", "写真", "头像", "美女", "少女", "男生", "女生", "模特", "自拍", "面部", "特写人物")),
    ("电影质感", ("电影", "胶片质感", "戏剧光", "大片", "宽屏", "景深", "光影对比", "暗调", "cinematic")),
    ("角色设定", ("角色", "三视图", "人设", "ip", "吉祥物", "盲盒人物", "拟人")),
    ("国风古韵", ("国风", "古风", "汉服", "水墨", "故宫", "敦煌", "书法", "中式", "仙侠", "青花瓷", "宋代", "唐朝", "旗袍")),
    ("短剧分镜", ("分镜", "短剧", "四格", "九宫格", "连环画", "故事板", "叙事", "剧情", "对话")),
    ("运镜特效", ("运镜", "推镜", "拉镜", "摇镜", "跟拍", "航拍", "升格", "慢动作", "匹配剪辑", "一镜到底", "转场", "特效", "延时")),
    ("电商主图", ("电商", "主图", "详情页", "商品图", "卖货", "带货", "淘宝", "京东", "小红书封面", "转化")),
    ("产品棚拍", ("棚拍", "白底", "产品", "包装", "香水", "耳机", "化妆品", "瓶身", "工业设计", "渲染", "手表", "鞋", "饮品")),
    ("品牌海报", ("海报", "宣传", "杂志封面", "排版", "字体", "封面", "展板", "banner", "活动图")),
    ("商业广告", ("广告", "商业", "品牌", "TVC", "营销", "联名", "创意广告")),
    ("日系动漫", ("动漫", "二次元", "日系", "漫风", "吉卜力", "新海诚", "赛璐璐", "chibi", "漫画", "动画")),
    ("3D手办", ("3d", "手办", "盲盒", "c4d", "blender", "黏土", "毛毡", "皮克斯", "公仔", "玩偶", "渲染")),
    ("赛博科幻", ("赛博", "科幻", "霓虹", "未来", "机甲", "太空", "宇航", "星际", "全息", "废土")),
    ("美食摄影", ("美食", "食物", "咖啡", "蛋糕", "甜点", "奶茶", "拉面", "火锅", "水果", "餐饮", "烘焙")),
    ("穿搭时尚", ("穿搭", "时尚", "街拍", "ootd", "礼服", "服装", "高定", "造型", "美妆", "口红")),
    ("建筑空间", ("建筑", "室内", "家居", "客厅", "书房", "咖啡店", "园林", "街道", "城市", "夜景", "风光", "风景", "山水")),
    ("信息图", ("信息图", "流程图", "架构图", "思维导图", "科普", "拆解", "爆炸图", "剖面图", "图解", "图表", "ppt", "幻灯片")),
    ("界面设计", ("ui", "界面", "app", "网页", "小程序", "仪表盘", "bento", "液态玻璃", "图标", "icon", "截图", "卡片")),
    ("表情包", ("表情包", "贴纸", "sticker", "emoji", "梗图", "搞笑", "吐槽", "萌")),
    ("微缩景观", ("微缩", "移轴", "等距", "箱庭", "沙盘", "立体书", "折纸", "纸雕")),
    ("复古胶片", ("复古", "胶片", "ccd", "宝丽来", "拍立得", "怀旧", "90年代", "80年代", "港风", "昭和", "y2k")),
    ("音乐编曲", ("音乐", "歌曲", "编曲", "bpm", "旋律", "人声", "古筝", "钢琴", "摇滚")),
    ("文案脚本", ("提纲", "脚本", "文案", "大纲", "总结", "采访")),
]

CATEGORY_DEFAULT_TAG = {
    "视频与分镜": "运镜特效",
    "人像与角色": "写实人像",
    "摄影与写实": "电影质感",
    "海报与平面": "品牌海报",
    "电商与产品": "电商主图",
    "插画与动漫": "日系动漫",
    "场景与建筑": "建筑空间",
    "信息图与 UI": "信息图",
    "音乐与文案": "音乐编曲",
}


def cjk_count(text: str) -> int:
    return sum(1 for ch in text if "\u4e00" <= ch <= "\u9fff")


def is_clean_chinese_item(title: str, prompt: str) -> bool:
    t = title.strip()
    p = prompt.strip()
    if len(t) < 2 or len(p) < 15:
        return False
    if cjk_count(t) < 2:
        return False
    p_cjk = cjk_count(p)
    if p_cjk < 15:
        return False
    ascii_letters = sum(1 for ch in p if ("a" <= ch <= "z" or "A" <= ch <= "Z"))
    # Filter mostly-English prompts that only carry a tiny Chinese label
    if ascii_letters > p_cjk * 4 and p_cjk < 35:
        return False
    lowered = p.lower()
    if "lorem ipsum" in lowered:
        return False
    return True


def fetch_bytes(url: str, timeout: int = 15, max_bytes: int = 10 * 1024 * 1024) -> bytes:
    req = Request(url, headers={"User-Agent": USER_AGENT})
    with urlopen(req, timeout=timeout) as resp:
        data = resp.read(max_bytes + 1)
        if len(data) > max_bytes:
            raise ValueError("Payload too large")
        return data


def fetch_json_with_fallback(urls: list[str], timeout: int = 20) -> Any:
    last_err: Exception | None = None
    for url in urls:
        try:
            raw = fetch_bytes(url, timeout=timeout, max_bytes=20 * 1024 * 1024)
            return json.loads(raw.decode("utf-8"))
        except Exception as err:
            last_err = err
    raise RuntimeError(f"Failed fetching {urls}: {last_err}")


def normalize_category(raw_cat: str, media_type: str, title: str, prompt: str, tags: list[str]) -> str:
    if media_type == "video" or raw_cat == "video":
        return "视频与分镜"
    if media_type == "audio" or raw_cat == "audio":
        return "音乐与文案"
    if raw_cat in CATEGORIES and raw_cat != "站内精选":
        return raw_cat
    # Match title intent first so incidental body nouns like "产品经理" do not misclassify.
    for scope in (f"{title} {' '.join(tags)}".lower(), f"{title} {prompt[:160]} {' '.join(tags)}".lower()):
        if any(k in scope for k in ("信息图", "流程图", "架构图", "思维导图", "bento", "液态玻璃", "界面", "爆炸图", "剖面", "ppt", "图表", "app截图")) or re.search(r"\bui\b", scope):
            return "信息图与 UI"
        if any(k in scope for k in ("电商", "主图", "棚拍", "商品", "带货", "包装设计", "护肤品", "化妆品", "香水瓶", "product", "commerce")):
            return "电商与产品"
        if any(k in scope for k in ("人像", "肖像", "头像", "自拍", "写真", "模特", "职业照", "角色设定", "三视图", "情侣", "portrait", "character")):
            return "人像与角色"
        if any(k in scope for k in ("海报", "杂志封面", "封面", "字体", "书法", "宣传", "小红书", "poster")):
            return "海报与平面"
        if any(k in scope for k in ("插画", "动漫", "漫画", "卡通", "手办", "盲盒", "chibi", "吉卜力", "黏土", "毛毡", "贴纸", "表情包", "illustration")):
            return "插画与动漫"
        if any(k in scope for k in ("建筑", "室内", "家居", "风景", "山水", "街道", "夜景", "微缩", "等距", "场景", "architecture", "scene")):
            return "场景与建筑"
        if any(k in scope for k in ("一镜到底", "匹配剪辑", "运镜", "分镜", "短剧", "seedance")):
            return "视频与分镜"
        if any(k in scope for k in ("音乐", "歌曲", "编曲", "文案", "提纲")):
            return "音乐与文案"
        if any(k in scope for k in ("摄影", "拍照", "美食", "胶片", "写实", "photo", "realistic", "ccd", "iphone", "抓拍")):
            return "摄影与写实"
    return "海报与平面"


def extract_clean_tags(category: str, title: str, prompt: str, raw_tags: list[str]) -> list[str]:
    text = f"{title} {prompt[:260]} {' '.join(raw_tags)}".lower()
    matched: list[str] = []
    for tag, keywords in TAG_RULES:
        if any(kw in text for kw in keywords):
            matched.append(tag)
        if len(matched) >= 3:
            break
    if not matched:
        default_tag = CATEGORY_DEFAULT_TAG.get(category)
        if default_tag:
            matched.append(default_tag)
    return matched[:3]


def clean_title(title: str) -> str:
    t = re.sub(r"\s+", " ", title).strip()
    t = re.sub(r"^(?:DavidWu|Freestylefly|YouMind|Banana).*?·\s*", "", t, flags=re.IGNORECASE).strip()
    return t[:60]


def clean_prompt(prompt: str) -> str:
    p = prompt.replace("\r\n", "\n").strip()
    p = re.sub(r"^\s*提示词[:：]\s*", "", p)
    return p


def clean_author(author: str | None) -> str:
    if not author:
        return ""
    a = author.strip()
    if a.startswith("http://") or a.startswith("https://"):
        return ""
    a = a.replace("@", "").strip()
    if len(a) > 32:
        a = a[:32]
    return a


def normalize_dedup_key(prompt: str) -> str:
    compact = re.sub(r"[\s\W_]+", "", prompt.lower())
    return hashlib.sha1(compact[:140].encode("utf-8")).hexdigest()


def collect_candidates() -> list[dict[str, Any]]:
    candidates: list[dict[str, Any]] = []

    # 1. cccyyywqq/awesome-gpt-image-prompts-zh (MIT)
    cc_files = [
        ("portrait-photography.md", "人像与角色"),
        ("ecommerce-product.md", "电商与产品"),
        ("poster-illustration.md", "海报与平面"),
        ("architecture-scene.md", "场景与建筑"),
        ("character-ip.md", "插画与动漫"),
        ("social-ui.md", "信息图与 UI"),
    ]
    for fname, cat_hint in cc_files:
        try:
            md = fetch_bytes(
                f"https://cdn.jsdelivr.net/gh/cccyyywqq/awesome-gpt-image-prompts-zh@main/cases/{fname}",
                timeout=15,
            ).decode("utf-8")
            sections = re.split(r"(?m)^##\s+", md)[1:]
            for sec in sections:
                lines = sec.splitlines()
                heading = re.sub(r"^R\d+\s+", "", lines[0]).strip()
                m_prompt = re.search(r"```(?:text|prompt)?\n([\s\S]*?)\n```", sec)
                m_img = re.search(r"!\[[^\]]*\]\(([^)]+)\)", sec)
                if not m_prompt or not m_img:
                    continue
                img_rel = m_img.group(1).strip().lstrip("./")
                while img_rel.startswith("../"):
                    img_rel = img_rel[3:]
                img_url = f"https://cdn.jsdelivr.net/gh/cccyyywqq/awesome-gpt-image-prompts-zh@main/{img_rel}"
                candidates.append({
                    "id": f"cczh-{fname[:-3]}-{len(candidates)+1}",
                    "sourceId": "awesome-gpt-image-prompts-zh",
                    "sourceName": "开源中文生图精选",
                    "rawCategory": cat_hint,
                    "mediaType": "image",
                    "title": heading,
                    "prompt": m_prompt.group(1),
                    "description": "",
                    "author": "MIT 开源案例",
                    "sourceUrl": f"https://github.com/cccyyywqq/awesome-gpt-image-prompts-zh/blob/main/cases/{fname}",
                    "mediaUrl": img_url,
                    "fallbackUrl": f"https://raw.githubusercontent.com/cccyyywqq/awesome-gpt-image-prompts-zh/main/{img_rel}",
                    "isVideo": False,
                    "rawTags": [cat_hint],
                })
        except Exception as err:
            print(f"[warn] cccyyywqq {fname}: {err}")

    # 2. AtlasCloudAI/awesome-seedance-2.5-prompts-skills (CC BY 4.0) - Chinese video/storyboard/ecommerce
    try:
        atlas = fetch_json_with_fallback([
            "https://cdn.jsdelivr.net/gh/AtlasCloudAI/awesome-seedance-2.5-prompts-skills@main/data/prompts_by_locale/zh.json",
            "https://raw.githubusercontent.com/AtlasCloudAI/awesome-seedance-2.5-prompts-skills/main/data/prompts_by_locale/zh.json",
        ])
        rows = atlas if isinstance(atlas, list) else (atlas.get("prompts") or atlas.get("items") or [])
        for row in rows:
            vid_url = (row.get("video_url") or "").strip()
            ref_imgs = row.get("reference_images") or []
            if isinstance(ref_imgs, str):
                try:
                    ref_imgs = json.loads(ref_imgs)
                except Exception:
                    ref_imgs = []
            media_url = ""
            is_video = False
            if isinstance(ref_imgs, list) and ref_imgs and isinstance(ref_imgs[0], str) and ref_imgs[0].startswith("http"):
                media_url = ref_imgs[0]
            elif vid_url.startswith("http"):
                media_url = vid_url
                is_video = True
            if not media_url:
                continue
            candidates.append({
                "id": f"seedance-{row.get('id', len(candidates)+1)}",
                "sourceId": "awesome-seedance-zh",
                "sourceName": "即梦 Seedance 视频库",
                "rawCategory": str(row.get("category") or "视频与分镜"),
                "mediaType": "video",
                "title": str(row.get("title") or ""),
                "prompt": str(row.get("prompt") or ""),
                "description": str(row.get("description") or ""),
                "author": str(row.get("author_name") or ""),
                "sourceUrl": str(row.get("source_link") or "https://github.com/AtlasCloudAI/awesome-seedance-2.5-prompts-skills"),
                "mediaUrl": media_url,
                "fallbackUrl": "",
                "isVideo": is_video,
                "rawTags": [str(row.get("category") or "")],
            })
    except Exception as err:
        print(f"[warn] AtlasCloudAI: {err}")

    # 3. yukkcat/image-prompts curated sources (keep those with reachable covers and Chinese prompts)
    yukk_sources = [
        ("youmind-gpt-image-2", "YouMind 精选图库"),
        ("youmind-nano-banana-pro", "Nano Banana 中文库"),
        ("awesome-gpt4o-image-prompts", "GPT-4o 中文生图"),
        ("banana-prompt-quicker", "Banana 灵感库"),
        ("awesome-gpt-image", "GPT Image 精选"),
        ("davidwu-gpt-image2-prompts", "GPT Image 2 中文合集"),
        ("freestylefly-gpt-image-2", "开源生图精选集"),
    ]
    for sid, sname in yukk_sources:
        try:
            rows = fetch_json_with_fallback([
                f"https://cdn.jsdelivr.net/gh/yukkcat/image-prompts@{YUKKCAT_REV}/dist/sources/{sid}.json",
                f"https://raw.githubusercontent.com/yukkcat/image-prompts/{YUKKCAT_REV}/dist/sources/{sid}.json",
            ])
            for row in rows:
                cover = (row.get("coverUrl") or "").strip()
                if not cover.startswith("https://"):
                    continue
                if "pbs.twimg.com" in cover or "camo.githubusercontent.com" in cover or "linux.do" in cover:
                    # Try CDN mirror if GitHub, skip blocked hosts cleanly
                    pass
                fallback = ""
                if cover.startswith("https://raw.githubusercontent.com/"):
                    parts = cover.removeprefix("https://raw.githubusercontent.com/").split("/", 3)
                    if len(parts) == 4:
                        owner, repo, branch, path = parts
                        fallback = cover
                        cover = f"https://cdn.jsdelivr.net/gh/{owner}/{repo}@{branch}/{path}"
                candidates.append({
                    "id": str(row.get("id") or f"{sid}-{len(candidates)+1}"),
                    "sourceId": sid,
                    "sourceName": sname,
                    "rawCategory": "",
                    "mediaType": "image",
                    "title": str(row.get("title") or ""),
                    "prompt": str(row.get("prompt") or ""),
                    "description": str(row.get("description") or ""),
                    "author": str(row.get("author") or ""),
                    "sourceUrl": str(row.get("sourceUrl") or ""),
                    "mediaUrl": cover,
                    "fallbackUrl": fallback,
                    "isVideo": False,
                    "rawTags": [str(t) for t in (row.get("tags") or [])],
                    "createdAt": str(row.get("createdAt") or ""),
                })
        except Exception as err:
            print(f"[warn] {sid}: {err}")

    # 4. benyshen/awesome-image-prompts (MIT)
    try:
        b = fetch_json_with_fallback([
            "https://cdn.jsdelivr.net/gh/benyshen/awesome-image-prompts@main/data/prompts.json",
            "https://raw.githubusercontent.com/benyshen/awesome-image-prompts/main/data/prompts.json",
        ])
        for row in b.get("items") or []:
            rel = str(row.get("image") or "").strip().lstrip("/")
            if not rel:
                continue
            is_vid = rel.lower().endswith((".mp4", ".mov", ".webm")) or row.get("media_type") == "video"
            if rel.startswith("http"):
                media_url = rel
                fallback = ""
            else:
                media_url = f"https://cdn.jsdelivr.net/gh/benyshen/awesome-image-prompts@main/{rel}"
                fallback = f"https://raw.githubusercontent.com/benyshen/awesome-image-prompts/main/{rel}"
            candidates.append({
                "id": f"beny-{row.get('id', len(candidates)+1)}",
                "sourceId": "awesome-image-prompts",
                "sourceName": "开源生图视频全集",
                "rawCategory": str(row.get("category") or ""),
                "mediaType": "video" if row.get("media_type") == "video" or row.get("category") == "video" else "image",
                "title": str(row.get("title") or ""),
                "prompt": str(row.get("prompt") or ""),
                "description": "",
                "author": "",
                "sourceUrl": "https://github.com/benyshen/awesome-image-prompts",
                "mediaUrl": media_url,
                "fallbackUrl": fallback,
                "isVideo": is_vid,
                "rawTags": [str(row.get("orig_category") or ""), str(row.get("category") or "")],
                "createdAt": str(row.get("created_at") or ""),
            })
    except Exception as err:
        print(f"[warn] benyshen: {err}")

    return candidates


def encode_png_to_webp(png_path: Path, dst: Path) -> bool:
    proc = subprocess.run(
        ["cwebp", "-quiet", "-q", "76", str(png_path), "-o", str(dst)],
        timeout=12,
        capture_output=True,
    )
    return proc.returncode == 0 and dst.exists() and dst.stat().st_size >= 300


def render_webp_thumb(media_url: str, fallback_url: str, is_video: bool, out_dir: Path) -> str | None:
    key = hashlib.sha1(media_url.encode("utf-8")).hexdigest()[:16]
    dst = out_dir / f"{key}.webp"
    if dst.exists() and dst.stat().st_size >= 300:
        return f"thumbs/{key}.webp"

    vf = "scale='min(420,iw)':'min(420,ih)':force_original_aspect_ratio=decrease"

    if is_video:
        for ss in ("00:00:01", "00:00:00"):
            for u in [media_url] + ([fallback_url] if fallback_url else []):
                png_fd, png_name = tempfile.mkstemp(prefix="prompt_vframe_", suffix=".png")
                os.close(png_fd)
                png_path = Path(png_name)
                try:
                    proc = subprocess.run(
                        [
                            "ffmpeg", "-y", "-loglevel", "error",
                            "-ss", ss, "-i", u,
                            "-frames:v", "1", "-vf", vf,
                            "-f", "image2", str(png_path),
                        ],
                        timeout=18,
                        capture_output=True,
                    )
                    if proc.returncode == 0 and png_path.exists() and png_path.stat().st_size > 100:
                        if encode_png_to_webp(png_path, dst):
                            return f"thumbs/{key}.webp"
                except Exception:
                    pass
                finally:
                    png_path.unlink(missing_ok=True)
        if dst.exists():
            dst.unlink(missing_ok=True)
        return None

    for u in [media_url] + ([fallback_url] if fallback_url else []):
        if not u:
            continue
        tmp_path: Path | None = None
        png_path: Path | None = None
        try:
            raw = fetch_bytes(u, timeout=10, max_bytes=12 * 1024 * 1024)
            if len(raw) < 256:
                continue
            fd, tmp_name = tempfile.mkstemp(prefix="prompt_img_")
            os.close(fd)
            tmp_path = Path(tmp_name)
            tmp_path.write_bytes(raw)

            png_fd, png_name = tempfile.mkstemp(prefix="prompt_scaled_", suffix=".png")
            os.close(png_fd)
            png_path = Path(png_name)

            proc = subprocess.run(
                [
                    "ffmpeg", "-y", "-loglevel", "error",
                    "-i", str(tmp_path),
                    "-frames:v", "1", "-vf", vf,
                    "-f", "image2", str(png_path),
                ],
                timeout=12,
                capture_output=True,
            )
            if proc.returncode == 0 and png_path.exists() and png_path.stat().st_size > 100:
                if encode_png_to_webp(png_path, dst):
                    return f"thumbs/{key}.webp"
        except Exception:
            pass
        finally:
            if tmp_path is not None:
                tmp_path.unlink(missing_ok=True)
            if png_path is not None:
                png_path.unlink(missing_ok=True)
    if dst.exists():
        dst.unlink(missing_ok=True)
    return None


def main() -> None:
    start = time.time()
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    THUMBS_DIR.mkdir(parents=True, exist_ok=True)

    for fname, url in LICENSE_URLS.items():
        try:
            data = fetch_bytes(url, timeout=12)
            (OUT_DIR / fname).write_bytes(data)
        except Exception as err:
            print(f"[warn] license {fname}: {err}")

    print("[1/3] Collecting candidates from open Chinese sources...")
    raw_candidates = collect_candidates()
    print(f"      raw candidates: {len(raw_candidates)}")

    filtered: list[dict[str, Any]] = []
    seen_prompts: set[str] = set()
    for item in raw_candidates:
        title = clean_title(item["title"])
        prompt = clean_prompt(item["prompt"])
        if not is_clean_chinese_item(title, prompt):
            continue
        dedup = normalize_dedup_key(prompt)
        if dedup in seen_prompts:
            continue
        seen_prompts.add(dedup)
        category = normalize_category(item["rawCategory"], item["mediaType"], title, prompt, item["rawTags"])
        tags = extract_clean_tags(category, title, prompt, item["rawTags"])
        item["cleanTitle"] = title
        item["cleanPrompt"] = prompt
        item["category"] = category
        item["tags"] = tags
        filtered.append(item)

    print(f"[2/3] Filtered clean Chinese unique items: {len(filtered)} -> compressing WebP thumbs...")

    lock = threading.Lock()
    done_count = 0
    kept: list[tuple[int, dict[str, Any], str]] = []

    def process(idx: int, item: dict[str, Any]) -> tuple[int, dict[str, Any], str] | None:
        nonlocal done_count
        thumb = render_webp_thumb(item["mediaUrl"], item.get("fallbackUrl") or "", item["isVideo"], THUMBS_DIR)
        with lock:
            done_count += 1
            if done_count % 100 == 0 or done_count == len(filtered):
                print(f"      progress: {done_count}/{len(filtered)} (ok={len(kept)})")
        if not thumb:
            return None
        return (idx, item, thumb)

    with ThreadPoolExecutor(max_workers=16) as pool:
        futures = [pool.submit(process, idx, item) for idx, item in enumerate(filtered)]
        for fut in as_completed(futures):
            res = fut.result()
            if res is not None:
                kept.append(res)

    kept.sort(key=lambda row: row[0])

    # Garbage collect orphan thumbs not referenced by current catalog
    used_thumbs = {thumb.split("/")[-1] for _, _, thumb in kept}
    for existing in THUMBS_DIR.glob("*.webp"):
        if existing.name not in used_thumbs:
            existing.unlink(missing_ok=True)

    catalog: list[dict[str, Any]] = []
    source_counts: dict[str, int] = {}
    category_counts: dict[str, int] = {}
    for _, item, thumb in kept:
        sid = item["sourceId"]
        cat = item["category"]
        source_counts[sid] = source_counts.get(sid, 0) + 1
        category_counts[cat] = category_counts.get(cat, 0) + 1
        entry: dict[str, Any] = {
            "id": item["id"],
            "sourceId": sid,
            "category": cat,
            "title": item["cleanTitle"],
            "prompt": item["cleanPrompt"],
            "tags": item["tags"],
            "coverUrl": thumb,
        }
        desc = (item.get("description") or "").strip()
        if desc and cjk_count(desc) >= 4:
            entry["description"] = desc[:200]
        author = clean_author(item.get("author"))
        if author:
            entry["author"] = author
        src_url = (item.get("sourceUrl") or "").strip()
        if src_url.startswith("https://"):
            entry["sourceUrl"] = src_url
        if item.get("createdAt"):
            entry["createdAt"] = item["createdAt"]
        catalog.append(entry)

    (OUT_DIR / "catalog.json").write_text(
        json.dumps(catalog, ensure_ascii=False, separators=(",", ":")),
        encoding="utf-8",
    )

    thumb_bytes = sum(p.stat().st_size for p in THUMBS_DIR.glob("*.webp"))
    manifest = {
        "schemaVersion": 2,
        "generatedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "total": len(catalog),
        "categories": [{"name": c, "count": category_counts.get(c, 0)} for c in CATEGORIES if category_counts.get(c, 0) > 0],
        "sources": [{"id": k, "count": v} for k, v in sorted(source_counts.items())],
        "thumbsBytes": thumb_bytes,
    }
    (OUT_DIR / "manifest.json").write_text(
        json.dumps(manifest, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )

    print(f"[3/3] Done in {time.time() - start:.1f}s: total={len(catalog)}, thumbs={thumb_bytes / 1024 / 1024:.2f} MB")
    print("Categories:", json.dumps(category_counts, ensure_ascii=False))
    print("Sources:", json.dumps(source_counts, ensure_ascii=False))


if __name__ == "__main__":
    main()
