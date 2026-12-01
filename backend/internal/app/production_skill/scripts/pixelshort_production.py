#!/usr/bin/env python3
"""PixelShort 生产客户端与安装器，要求 Python 3.9 以上，仅使用标准库。"""
import argparse
import contextlib
import getpass
import hashlib
import io
import json
import os
from pathlib import Path, PurePosixPath
import re
import secrets
import shutil
import stat
import sys
import tempfile
import urllib.error
import urllib.parse
import urllib.request
import zipfile

API = "/api/production"
NAME = "pixelshort-production"
MAX_PACKAGE = 8 * 1024 * 1024
MAX_UNPACKED = 32 * 1024 * 1024
MAX_RESPONSE = 16 * 1024 * 1024
TOOLS = {"capabilities", "input_create", "preview", "start", "get", "list",
         "events", "control", "review", "artifacts"}


def digest(data):
    return hashlib.sha256(data).hexdigest()


def site_url(value):
    p = urllib.parse.urlsplit(value.rstrip("/"))
    if (not p.netloc or p.username or p.password or p.path or p.query or p.fragment
            or (p.scheme != "https" and not
                (p.scheme == "http" and p.hostname in ("localhost", "127.0.0.1", "::1")))):
        raise ValueError("站点必须是 HTTPS origin（本地回环开发允许 HTTP）")
    return urllib.parse.urlunsplit((p.scheme, p.netloc.lower(), "", "", ""))


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        raise RuntimeError("拒绝重定向；当前客户端尚不支持云存储签名跳转下载，请使用站点页面下载")


def no_symlink(path):
    # 独立状态与安装路径的每级目录都不可借符号链接指向其他用户文件。
    path = Path(path).absolute()
    for part in (path, *path.parents):
        if part.is_symlink():
            raise RuntimeError("路径包含符号链接")


def atomic_json(path, value):
    no_symlink(path)
    path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    path.parent.chmod(0o700)
    fd, temporary = tempfile.mkstemp(dir=path.parent, prefix=".state-")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as output:
            json.dump(value, output, ensure_ascii=False, sort_keys=True)
            output.flush()
            os.fsync(output.fileno())
        os.replace(temporary, path)
    finally:
        Path(temporary).unlink(missing_ok=True)


def read_json(path):
    no_symlink(path)
    return json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}


@contextlib.contextmanager
def recovery_lock(path):
    # 请求键的读、生成、落盘必须串行；并行 Agent 不能为同一意图生成不同键。
    if os.name != "posix":
        raise RuntimeError("恢复记录的安全锁当前要求 POSIX 宿主")
    import fcntl
    no_symlink(path)
    path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    path.parent.chmod(0o700)
    fd = os.open(path, os.O_CREAT | os.O_RDWR | os.O_NOFOLLOW, 0o600)
    try:
        fcntl.flock(fd, fcntl.LOCK_EX)
        yield
    finally:
        os.close(fd)


def validate_manifest(m):
    if (not isinstance(m, dict) or m.get("name") != NAME or m.get("apiVersion") != 1
            or not isinstance(m.get("minApiVersion"), int)
            or not isinstance(m.get("maxApiVersion"), int)
            or not m["minApiVersion"] <= 1 <= m["maxApiVersion"]):
        raise RuntimeError("Skill/API 版本不兼容，请重新获取安装说明")
    if (not re.fullmatch(r"[0-9a-f]{64}", str(m.get("sha256", "")))
            or m.get("version") != m["sha256"][:16]
            or type(m.get("size")) is not int or not 0 < m["size"] <= MAX_PACKAGE
            or not re.fullmatch(r"[0-9a-f]{64}", str(m.get("installerSha256", "")))
            or type(m.get("installerSize")) is not int
            or not 0 < m["installerSize"] <= MAX_PACKAGE):
        raise RuntimeError("无效的 Skill 清单")
    if (m.get("downloadUrl") != API + "/skill/releases/" + m["version"] + ".zip"
            or m.get("installerUrl") != API + "/skill/install.py"):
        raise RuntimeError("清单下载路径不匹配")
    return m


def unpack_package(data, manifest, dest):
    if len(data) != manifest["size"] or digest(data) != manifest["sha256"]:
        raise RuntimeError("Skill 包大小或 SHA256 不匹配；重新查询 latest 后再试")
    managed, normalized_names, total = {}, set(), 0
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        entries = archive.infolist()
        if not 1 <= len(entries) <= 128:
            raise RuntimeError("包条目数量超限")
        for entry in entries:
            p = PurePosixPath(entry.filename)
            mode = entry.external_attr >> 16
            if ("\\" in entry.filename or "\x00" in entry.filename
                    or p.is_absolute() or ".." in p.parts or ":" in entry.filename
                    or len(p.parts) < 2 or p.parts[0] != NAME
                    or entry.is_dir() or (stat.S_IFMT(mode) not in (0, stat.S_IFREG))):
                raise RuntimeError("包包含不安全路径或非普通文件")
            relative = p.relative_to(NAME).as_posix()
            if relative.casefold() == ".managed.json" or relative.casefold() in normalized_names:
                raise RuntimeError("包路径冲突")
            normalized_names.add(relative.casefold())
            total += entry.file_size
            if total > MAX_UNPACKED or entry.file_size > MAX_PACKAGE:
                raise RuntimeError("解压体积超限")
            content = archive.read(entry)
            output = dest / relative
            output.parent.mkdir(parents=True, exist_ok=True)
            output.write_bytes(content)
            managed[relative] = digest(content)
    if not {"SKILL.md", "scripts/pixelshort_production.py"} <= managed.keys():
        raise RuntimeError("Skill 缺少必要文件")
    return managed


class Client:
    def __init__(self, site, profile="default"):
        self.site = site_url(site)
        if not re.fullmatch(r"[A-Za-z0-9_.-]{1,64}", profile):
            raise ValueError("无效的主体配置名称")
        base = Path(os.environ.get("XDG_CONFIG_HOME", str(Path.home() / ".config")))
        self.root = base / NAME / digest(self.site.encode()) / profile
        self.config = self.root / "credentials.json"
        self.opener = urllib.request.build_opener(NoRedirect())

    def token(self):
        token = os.environ.get("PIXELSHORT_PRODUCTION_TOKEN") or read_json(self.config).get("token")
        if not token or any(ch.isspace() for ch in token):
            raise RuntimeError("请使用 token 子命令隐藏输入，或设置 PIXELSHORT_PRODUCTION_TOKEN")
        return token

    def state_path(self):
        # Token 轮换时保守隔离；同一账号可显式迁移记录，不能将另一主体的运行自动混入。
        return self.root / ("recovery-" + digest(self.token().encode()) + ".json")

    def request(self, path, method="GET", data=None, auth=True, binary=False, maximum=MAX_RESPONSE):
        target = urllib.parse.urljoin(self.site + "/", path)
        parsed = urllib.parse.urlsplit(target)
        if parsed.username or parsed.password or parsed.fragment or site_url(
                urllib.parse.urlunsplit((parsed.scheme, parsed.netloc, "", "", ""))) != self.site:
            raise RuntimeError("拒绝跨站点请求")
        headers = {"Accept": "application/octet-stream" if binary else "application/json"}
        if auth:
            headers["Authorization"] = "Bearer " + self.token()
        body = None
        if data is not None:
            body = json.dumps(data, ensure_ascii=False).encode()
            headers["Content-Type"] = "application/json"
        try:
            with self.opener.open(urllib.request.Request(target, data=body, method=method,
                                                      headers=headers), timeout=60) as response:
                content = response.read(maximum + 1)
        except urllib.error.HTTPError as exc:
            # 不打印响应体、URL 或请求头，避免代理错误把凭据和签名链接带入日志。
            code = exc.code
            exc.close()
            raise RuntimeError("请求失败，HTTP %d；结果未知时先核对原请求，禁止换键重试" % code) from None
        except urllib.error.URLError:
            raise RuntimeError("网络错误；写请求结果可能未知，保留原幂等键并先查询") from None
        if len(content) > maximum:
            raise RuntimeError("响应体积超限")
        if binary:
            return content
        envelope = json.loads(content)
        if not isinstance(envelope, dict) or envelope.get("code") != 0 or "data" not in envelope:
            code = envelope.get("code") if isinstance(envelope, dict) else "invalid"
            raise RuntimeError("生产 API 失败，code=%s" % code)
        return envelope["data"]

    def manifest(self):
        return validate_manifest(self.request(API + "/skill/latest", auth=False))

    def call(self, tool, arguments):
        with recovery_lock(self.state_path().with_suffix(".lock")):
            return self._call_locked(tool, arguments)

    def _call_locked(self, tool, arguments):
        tool = tool.removeprefix("production_")
        if tool not in TOOLS or not isinstance(arguments, dict):
            raise ValueError("仅支持生产工具和 JSON 对象参数")
        # 启动仅引用已冻结预览，不能继续发送旧合同的 request/limits 造成静默忽略。
        if tool == "start" and (set(arguments) - {"previewId", "digest", "idempotencyKey"}
                or not all(isinstance(arguments.get(k), str) and arguments[k] for k in ("previewId", "digest"))):
            raise RuntimeError("start 仅接受 previewId、digest 和可选 idempotencyKey")
        if tool == "review" and ("approve" in arguments or type(arguments.get("approved")) is not bool):
            raise RuntimeError("review 必须显式设置 approved 布尔值，不能使用 approve")
        if tool == "list" and arguments:
            raise RuntimeError("当前 list 仅接受空对象，尚不支持分页或筛选参数")
        if tool == "events" and set(arguments) - {"runId", "after"}:
            raise RuntimeError("当前 events 仅接受 runId/after，每次最多返回 100 条")
        writable = tool in {"start", "control", "review"}
        state = read_json(self.state_path())
        if writable:
            intent = digest(json.dumps([tool, {k: v for k, v in arguments.items() if k != "idempotencyKey"}],
                                       sort_keys=True, separators=(",", ":")).encode())
            saved = state.setdefault("requests", {}).get(intent, {})
            supplied = arguments.get("idempotencyKey")
            if saved and supplied and supplied != saved["key"]:
                raise RuntimeError("相同请求已有恢复键；请核对原结果，不得更换键")
            key = supplied or saved.get("key") or secrets.token_urlsafe(24)
            arguments = {**arguments, "idempotencyKey": key}
            state["requests"][intent] = {"key": key, "tool": tool, "status": "unknown"}
            atomic_json(self.state_path(), state)
        result = self.request(API + "/call", "POST", {"tool": "production_" + tool, "arguments": arguments})
        if writable:
            state["requests"][intent]["status"] = "returned"
            if isinstance(result, dict):
                state["requests"][intent]["runId"] = result.get("runId") or result.get("id")
        if isinstance(result, dict):
            run_id = arguments.get("runId") or result.get("runId") or (result.get("run") or {}).get("id")
            if run_id:
                state["lastRunId"] = run_id
                if "nextCursor" in result:
                    state.setdefault("cursors", {})[run_id] = result["nextCursor"]
        atomic_json(self.state_path(), state)
        return result

    def install(self, target):
        if os.name == "nt":
            raise RuntimeError("当前原子安装要求 POSIX 符号链接；Windows 请由宿主安全导入已验证包")
        target = Path(target).expanduser().absolute()
        no_symlink(target.parent)
        # 凭据及恢复状态绝不能进入可分享的 Skill 目录。
        config_base = self.root.absolute()
        if config_base == target or target in config_base.parents or config_base in target.parents:
            raise RuntimeError("Skill 与凭据目录必须独立")
        manifest = self.manifest()
        current_installer = Path(__file__).read_bytes()
        if (len(current_installer) != manifest["installerSize"]
                or digest(current_installer) != manifest["installerSha256"]):
            raise RuntimeError("安装器与当前发布不一致；重新下载并校验安装器后运行")
        data = self.request(manifest["downloadUrl"], auth=False, binary=True, maximum=MAX_PACKAGE)
        target.parent.mkdir(parents=True, exist_ok=True)
        releases = target.parent / ("." + target.name + ".releases")
        no_symlink(releases)
        releases.mkdir(mode=0o700, exist_ok=True)
        previous = None
        if target.exists() or target.is_symlink():
            if not target.is_symlink() or target.resolve().parent != releases.resolve():
                raise RuntimeError("目标已存在且非本站受管安装，请使用独立名称")
            previous = target.resolve()
            old = read_json(previous / ".managed.json")
            if old.get("site") != self.site or not isinstance(old.get("files"), dict):
                raise RuntimeError("目标属于其他站点或缺少受管清单")
            for relative, expected in old["files"].items():
                p = previous / relative
                no_symlink(p)
                if not p.is_file() or digest(p.read_bytes()) != expected:
                    raise RuntimeError("检测到本地修改；保留原安装，请另选旁路目录")
        stage = Path(tempfile.mkdtemp(dir=releases, prefix=".stage-"))
        link = target.parent / ("." + target.name + ".switch-" + secrets.token_hex(8))
        try:
            files = unpack_package(data, manifest, stage)
            if previous:
                old_files = old["files"]
                for p in previous.rglob("*"):
                    no_symlink(p)
                    relative = p.relative_to(previous).as_posix()
                    if p.is_file() and relative not in old_files and relative != ".managed.json":
                        dest = stage / relative
                        if dest.exists():
                            raise RuntimeError("新增受管文件与用户文件冲突")
                        dest.parent.mkdir(parents=True, exist_ok=True)
                        shutil.copy2(p, dest)
            atomic_json(stage / ".managed.json", {"site": self.site, "version": manifest["version"], "files": files})
            release = releases / (manifest["version"] + "-" + secrets.token_hex(8))
            os.replace(stage, release)
            link.symlink_to(release, target_is_directory=True)
            os.replace(link, target)
            return {"installed": str(target), "version": manifest["version"], "site": self.site,
                    "connectionVerified": False, "message": "包已安装；请单独完成宿主配置、认证及只读 status/MCP 握手验证"}
        finally:
            link.unlink(missing_ok=True)
            if stage.exists():
                shutil.rmtree(stage)


def json_argument(value):
    value = sys.stdin.read() if value == "-" else Path(value).read_text(encoding="utf-8")
    result = json.loads(value)
    if not isinstance(result, dict):
        raise ValueError("参数文件必须是 JSON 对象")
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--site", required=True)
    parser.add_argument("--profile", default="default", help="主体配置名称；不同账号使用不同名称")
    sub = parser.add_subparsers(dest="command", required=True)
    for command in ("install", "update"):
        sub.add_parser(command).add_argument("--target", required=True)
    for command in ("version", "status", "token", "logout", "recovery"):
        sub.add_parser(command)
    inp = sub.add_parser("input")
    inp.add_argument("--file", required=True)
    inp.add_argument("--name")
    for command in ("preview", "start", "get", "list", "events", "control", "review", "artifacts"):
        sub.add_parser(command).add_argument("--json", required=True, help="JSON 文件或 -（标准输入）")
    call = sub.add_parser("call")
    call.add_argument("tool")
    call.add_argument("--json", required=True)
    download = sub.add_parser("download")
    download.add_argument("--url", required=True, help="仅同站点受权产物 URL")
    download.add_argument("--output", required=True)
    download.add_argument("--max-bytes", type=int, default=512 * 1024 * 1024)
    args = parser.parse_args()
    client = Client(args.site, args.profile)
    if args.command in ("install", "update"):
        result = client.install(args.target)
    elif args.command == "version":
        result = client.manifest()
    elif args.command == "token":
        if not sys.stdin.isatty():
            raise RuntimeError("隐藏输入需要真实终端；自动化请使用宿主秘密环境变量")
        token = getpass.getpass("生产 Token（隐藏输入，不要发到聊天）：")
        if not token or any(c.isspace() for c in token):
            raise ValueError("无效 Token")
        atomic_json(client.config, {"token": token})
        result = {"saved": True, "site": client.site}
    elif args.command == "logout":
        no_symlink(client.config)
        client.config.unlink(missing_ok=True)
        result = {"localCredentialsRemoved": True, "message": "环境变量需另行清除；服务端 Token 未撤销，请在生产接入页撤销"}
    elif args.command == "recovery":
        result = read_json(client.state_path())
    elif args.command == "status":
        result = {"manifest": client.manifest(), "capabilities": client.call("capabilities", {})}
    elif args.command == "input":
        path = Path(args.file)
        if path.stat().st_size > MAX_RESPONSE:
            raise ValueError("输入超出客户端直接提交上限；请使用服务端上传能力")
        result = client.call("input_create", {"text": path.read_text(encoding="utf-8"),
                            "name": args.name or path.name})
    elif args.command == "download":
        if not 0 < args.max_bytes <= 2 * 1024 * 1024 * 1024:
            raise ValueError("无效下载体积上限")
        output = Path(args.output).expanduser().absolute()
        no_symlink(output)
        if output.exists():
            raise RuntimeError("输出已存在，请选择新路径")
        # 先完成校验与下载再独占创建目标，避免失败留下被误认成成片的文件。
        content = client.request(args.url, binary=True, maximum=args.max_bytes)
        with output.open("xb") as stream:
            stream.write(content)
        result = {"downloaded": str(output), "size": len(content)}
    else:
        result = client.call(args.tool if args.command == "call" else args.command, json_argument(args.json))
    print(json.dumps(result, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    try:
        main()
    except (RuntimeError, ValueError, OSError, zipfile.BadZipFile, KeyError) as exc:
        # 异常只打印已知安全的业务说明；系统异常路径可能包含签名链接或敏感主体信息。
        message = str(exc) if isinstance(exc, RuntimeError) else "输入、文件或安装包无效，请检查配置"
        print(message, file=sys.stderr)
        sys.exit(1)
