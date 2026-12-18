"""Build the credential-free Yunzong AI declarative plugin deterministically."""
import copy
import json
import pathlib
import zipfile

HERE = pathlib.Path(__file__).resolve().parent
ROOT = HERE.parents[1]
SITE = "https://api.yunzongai.com"


def ref(path):
    return {"$ref": path}


def optional(path):
    return {"$omitEmpty": ref(path)}


def media_urls(kind):
    return {"$omitEmpty": {"$map": {"from": {"$sortByOrder": ref("request." + kind)}, "as": "media", "in": ref("media.value")}}}


def provider(identifier, label, capability, endpoint, body):
    output = {"image": "images", "video": "videos", "audio": "audios"}[capability]
    return {
        "id": identifier, "label": label, "capabilities": [capability],
        "scopes": ["admin.system-channel", "user.custom-channel", "canvas", "creation", "agent"],
        "baseUrl": SITE, "requiresPublicMediaUrls": True,
        "auth": {"type": "bearer", "field": "apiKey"},
        "create": {"method": "POST", "path": endpoint, "originPath": True, "contentType": "application/json", "body": body},
        "poll": {"method": "GET", "path": "/v1/tasks/{{taskId}}", "originPath": True},
        "result": {"method": "GET", "path": "/v1/tasks/{{taskId}}/artifacts", "originPath": True},
        "response": {
            "taskIdPaths": ["data.0.task_id", "data.id", "task_id", "id"],
            "statusPaths": ["status", "data.status"],
            "errorPaths": ["error.code"], "messagePaths": ["fail_reason", "error.message", "data.error.message"],
            "resultEphemeral": True,
            output: {"$map": {"from": {"$filter": {"from": ref("response.artifacts"), "as": "artifact", "where": {"$eq": [ref("artifact.type"), capability]}}}, "as": "artifact", "in": {"url": ref("artifact.content_url"), "mimeType": ref("artifact.mime_type")}}},
        },
    }


def build():
    template = json.loads((ROOT / "plugin-packages/newapi-chat/manifest.json").read_text(encoding="utf-8"))
    chat = copy.deepcopy(template["contributes"]["providers"][0])
    chat = json.loads(json.dumps(chat).replace("newapi-chat", "yunzong-ai-text"))
    chat.update(label="云踪AI · 文本", baseUrl=SITE)
    # APIMart defaults to SSE when stream is absent; the host sets true when streaming.
    chat["create"]["body"]["stream"] = False
    images = provider("yunzong-ai-image", "云踪AI · 图片", "image", "/apimart/v1/images/generations", {
        "model": ref("request.model"), "prompt": ref("request.prompt"),
        "size": {"$coalesce": [ref("request.aspectRatio"), "1:1"]},
        "resolution": {"$coalesce": [ref("request.resolution"), "1k"]},
        "quality": {"$omitEmpty": {"$if": {
            "condition": {"$in": [ref("request.model"), ["gpt-image-2", "gpt-image-2-ext", "gpt-image-2.5-ext"]]},
            "then": None, "else": {"$coalesce": [ref("request.quality"), "medium"]},
        }}},
        "n": {"$coalesce": [ref("request.imageCount"), 1]}, "image_urls": media_urls("images"),
    })
    images["imageParameters"] = [
        {"name": "size", "label": "画幅比例", "type": "string", "binding": "aspectRatio", "encoding": "ratio", "values": ["1:1", "16:9", "9:16", "4:3", "3:4", "3:2", "2:3", "5:4", "4:5", "2:1", "1:2", "3:1", "1:3", "21:9", "9:21"], "default": "1:1"},
        {"name": "imageResolution", "label": "分辨率", "type": "string", "binding": "resolution", "values": ["1k", "2k", "4k"], "default": "1k"},
        {"name": "quality", "label": "画质", "type": "string", "binding": "quality", "values": ["low", "medium", "high", "xhigh", "max", "auto"], "default": "medium"},
        {"name": "count", "label": "生成数量", "type": "integer", "binding": "imageCount", "min": 1, "max": 4, "default": 1},
    ]
    legacy_video = {"$in": [ref("request.model"), ["seedance-1-0-pro-fast", "seedance-1-0-pro-quality"]]}
    def modern_only(path):
        return {"$omitEmpty": {"$if": {"condition": legacy_video, "then": None, "else": ref(path)}}}

    seedance = provider("yunzong-ai-seedance", "云踪AI · Seedance 视频", "video", "/apimart/v1/videos/generations", {
        "model": ref("request.model"), "prompt": ref("request.prompt"),
        "duration": ref("request.duration"), "size": modern_only("request.aspectRatio"), "resolution": ref("request.resolution"),
        "aspect_ratio": {"$omitEmpty": {"$if": {"condition": legacy_video, "then": ref("request.aspectRatio"), "else": None}}},
        "generate_audio": modern_only("request.generateAudio"), "watermark": modern_only("request.watermark"),
        "image_urls": media_urls("images"),
        "video_urls": media_urls("videos"), "audio_urls": media_urls("audios"),
    })
    seedance["videoReferences"] = {"layout": "image-urls", "token": "参考图{n}", "dramaTailFrame": "reference-image"}
    h3 = provider("yunzong-ai-h3", "云踪AI · RunningHub H3", "video", "/v1/videos", {
        "model": ref("request.model"), "prompt": ref("request.prompt"),
        "duration": ref("request.duration"), "aspect_ratio": ref("request.aspectRatio"), "resolution": ref("request.resolution"),
    })
    h3["create"]["contentType"] = "multipart/form-data"
    h3["create"]["files"] = [
        {"name": "input_reference[]", "source": {"$sortByOrder": ref("request.images")}},
        {"name": "video_reference[]", "source": {"$sortByOrder": ref("request.videos")}},
        {"name": "audio_reference[]", "source": {"$sortByOrder": ref("request.audios")}},
    ]
    h3["videoReferences"] = {"layout": "multipart-references", "token": "参考图{n}", "dramaTailFrame": "reference-image"}
    krea = provider("yunzong-ai-krea2", "云踪AI · RunningHub Krea2", "image", "/v1/images/generations", {
        "model": ref("request.model"), "prompt": ref("request.prompt"),
        "aspect_ratio": {"$coalesce": [ref("request.aspectRatio"), "1:1"]},
        "resolution": {"$coalesce": [ref("request.resolution"), "2K"]},
        # Explicitly omit OpenAI's pixel size: RunningHub uses aspect_ratio + resolution.
        "size": {"$omitEmpty": None},
        "images": media_urls("images"),
    })
    krea["imageParameters"] = copy.deepcopy(images["imageParameters"])
    krea["imageParameters"] = [p for p in krea["imageParameters"] if p["name"] != "quality"]
    krea["imageParameters"][0]["values"] = ["1:1", "16:9", "9:16", "4:3", "3:4", "3:2", "2:3"]
    krea["imageParameters"][1].update(values=["1K", "2K"], default="2K")
    krea["imageParameters"][-1]["max"] = 1
    # The gateway's OpenAI Images bridge returns a synchronous data[].url response.
    krea["response"]["images"] = {"$if": {
        "condition": {"$gt": [{"$len": ref("response.data")}, 0]},
        "then": {"$map": {"from": ref("response.data"), "as": "image", "in": {"url": ref("image.url")}}},
        "else": krea["response"]["images"],
    }}
    audio = provider("yunzong-ai-suno", "云踪AI · Suno 音乐", "audio", "/apimart/v1/music/generations", {
        "model": ref("request.model"), "prompt": ref("request.prompt"),
        "version": {"$coalesce": [ref("request.providerOptions.yunzong-ai-suno.version"), "v6"]},
        **{key: optional("request.providerOptions.yunzong-ai-suno." + key) for key in ["title", "style", "custom", "instrumental", "auto_lyrics"]},
    })
    manifest = {
        "apiVersion": "yingce.plugin/v2", "id": "yunzong-ai", "name": "云踪AI", "version": "1.1.3", "author": "云踪AI",
        "description": "云踪AI 国内网关：DeepSeek 文本、GPT Image 2+ 图片、H3 / Seedance 视频与 Suno 音乐。",
        "documentation": (HERE / "README.md").read_text(encoding="utf-8"),
        "permissions": ["generation.run", "media.read"],
        "configuration": {"fields": [{"name": "apiKey", "type": "secret", "label": "云踪AI API Key", "required": True}]},
        "contributes": {"providers": [chat, images, seedance, h3, krea, audio]},
    }
    (HERE / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    target = HERE.with_suffix(".yingce-plugin")
    with zipfile.ZipFile(target, "w", zipfile.ZIP_DEFLATED) as archive:
        for name in ["manifest.json", "README.md"]:
            entry = zipfile.ZipInfo(name, (2026, 1, 1, 0, 0, 0))
            entry.compress_type = zipfile.ZIP_DEFLATED
            entry.external_attr = 0o100644 << 16
            archive.writestr(entry, (HERE / name).read_bytes())
    print(target)


if __name__ == "__main__":
    build()
