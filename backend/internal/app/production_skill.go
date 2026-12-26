package app

import (
	"archive/zip"
	"bytes"
	"crypto/sha256"
	"embed"
	"fmt"
	"io/fs"
	"net/url"
	"sort"
	"strings"
	"sync"
	"time"

	builtin "yingce/backend/builtin"
	"yingce/backend/internal/buildinfo"
	"yingce/backend/internal/model"
)

// 生产接入包与后端一起发布，不能包含用户凭据或运行状态。
//
//go:embed production_skill/SKILL.md production_skill/references/* production_skill/scripts/pixelshort_production.py
var productionSkillFS embed.FS

type productionSkillCacheEntry struct {
	release ProductionSkillManifest
	data    []byte
	err     error
}

var productionSkillCache sync.Map

type ProductionSkillManifest struct {
	Name            string `json:"name"`
	Version         string `json:"version"`
	ServerVersion   string `json:"serverVersion"`
	APIVersion      int    `json:"apiVersion"`
	MinAPIVersion   int    `json:"minApiVersion"`
	MaxAPIVersion   int    `json:"maxApiVersion"`
	SHA256          string `json:"sha256"`
	Size            int    `json:"size"`
	DownloadURL     string `json:"downloadUrl"`
	InstallerURL    string `json:"installerUrl"`
	InstallerSHA256 string `json:"installerSha256"`
	InstallerSize   int    `json:"installerSize"`
}

func ProductionSkillInstaller() ([]byte, error) {
	return productionSkillFS.ReadFile("production_skill/scripts/pixelshort_production.py")
}

func ProductionSkillPackage() (ProductionSkillManifest, []byte, error) {
	return productionSkillPackageForBrand(model.DefaultBuiltinSkillBrand)
}

// ProductionSkillPackageForBrand builds or returns the cached production Skill
// ZIP for a site brand; packaged guides use the same brand as the in-app copies.
func ProductionSkillPackageForBrand(brand string) (ProductionSkillManifest, []byte, error) {
	return productionSkillPackageForBrand(brand)
}

func productionSkillPackageForBrand(brand string) (ProductionSkillManifest, []byte, error) {
	brand = strings.TrimSpace(brand)
	if brand == "" {
		brand = model.DefaultBuiltinSkillBrand
	}
	if cached, ok := productionSkillCache.Load(brand); ok {
		entry := cached.(productionSkillCacheEntry)
		return entry.release, bytes.Clone(entry.data), entry.err
	}
	entry := buildProductionSkillPackage(brand)
	actual, _ := productionSkillCache.LoadOrStore(brand, entry)
	stored := actual.(productionSkillCacheEntry)
	return stored.release, bytes.Clone(stored.data), stored.err
}

func buildProductionSkillPackage(brand string) productionSkillCacheEntry {
	var names []string
	err := fs.WalkDir(productionSkillFS, "production_skill", func(path string, d fs.DirEntry, walkErr error) error {
		if walkErr == nil && !d.IsDir() {
			names = append(names, path)
		}
		return walkErr
	})
	if err != nil {
		return productionSkillCacheEntry{err: err}
	}
	sort.Strings(names)
	var buf bytes.Buffer
	w := zip.NewWriter(&buf)
	for _, name := range names {
		data, readErr := productionSkillFS.ReadFile(name)
		if readErr != nil {
			return productionSkillCacheEntry{err: readErr}
		}
		data = []byte(model.RenderBuiltinBrand(string(data), brand))
		if err = writeProductionSkillMember(w, "pixelshort-production/"+strings.TrimPrefix(name, "production_skill/"), data); err != nil {
			return productionSkillCacheEntry{err: err}
		}
	}
	for _, guideID := range model.PlatformGuideSkillIDs {
		err = fs.WalkDir(builtin.FS, guideID, func(guidePath string, item fs.DirEntry, walkErr error) error {
			if walkErr != nil || item.IsDir() {
				return walkErr
			}
			data, readErr := builtin.FS.ReadFile(guidePath)
			if readErr != nil {
				return readErr
			}
			data = []byte(model.RenderBuiltinBrand(string(data), brand))
			return writeProductionSkillMember(w, "pixelshort-production/guides/"+guidePath, data)
		})
		if err != nil {
			return productionSkillCacheEntry{err: err}
		}
	}
	if err := w.Close(); err != nil {
		return productionSkillCacheEntry{err: err}
	}
	installer, err := ProductionSkillInstaller()
	if err != nil {
		return productionSkillCacheEntry{err: err}
	}
	data := buf.Bytes()
	digest := fmt.Sprintf("%x", sha256.Sum256(data))
	version := digest[:16]
	release := ProductionSkillManifest{Name: "pixelshort-production", Version: version, ServerVersion: buildinfo.Current().Version, APIVersion: 1, MinAPIVersion: 1, MaxAPIVersion: 1, SHA256: digest, Size: len(data), DownloadURL: "/api/production/skill/releases/" + version + ".zip", InstallerURL: "/api/production/skill/install.py", InstallerSHA256: fmt.Sprintf("%x", sha256.Sum256(installer)), InstallerSize: len(installer)}
	return productionSkillCacheEntry{release: release, data: data}
}

func writeProductionSkillMember(w *zip.Writer, name string, data []byte) error {
	h := &zip.FileHeader{Name: name, Method: zip.Deflate}
	h.SetModTime(time.Date(1980, 1, 1, 0, 0, 0, 0, time.UTC))
	h.SetMode(0644)
	entry, err := w.CreateHeader(h)
	if err != nil {
		return err
	}
	_, err = entry.Write(data)
	return err
}

// site 必须来自已校验的公开配置，不能从请求 Host 推测生产入口。
func ProductionInstallInstructions(site string) string {
	u, err := url.Parse(site)
	if err != nil || u.Host == "" || u.User != nil || u.RawQuery != "" || u.Fragment != "" || (u.Path != "" && u.Path != "/") {
		return ""
	}
	if u.Scheme != "https" && !(u.Scheme == "http" && (u.Hostname() == "localhost" || u.Hostname() == "127.0.0.1" || u.Hostname() == "::1")) {
		return ""
	}
	site = strings.TrimRight(site, "/")
	return fmt.Sprintf(`请为当前 Agent 配置 PixelShort 生产 MCP，并安装配套 pixelshort-production Skill。
站点：%[1]s
MCP：%[1]s/api/production/mcp（Streamable HTTP，浏览器 OAuth + PKCE）
Skill 清单：%[1]s/api/production/skill/latest
无凭据安装器：%[1]s/api/production/skill/install.py
授权管理与手动 Token：%[1]s/settings?section=production

来源选择：canvas_media_preview 返回 requiresSourceConfirmation=true 时，根据我已有明确指令选择来源；有歧义就在对话中询问我，不打开浏览器审批单次操作，不得虚构我的选择。保持原 arguments 不变，追加 sourceConfirmationId 和 sourceDecision={approve:true,nodeId:候选节点ID} 再次预检；独立创作 nodeId 为空字符串，拒绝 approve=false。没有 previewId/digest 就不能调用 canvas_media_start，被拒绝则停止。安装连接时仍需 OAuth 账号授权。

1. 先识别实际宿主、MCP 配置和 Skill 目录，复用本站已有连接，保留其他连接；同名不同站点另取名称。此接入用于个人短剧生产，不要连接或借用后台管理 MCP。
2. 优先浏览器授权。Codex 使用 codex mcp add pixelshort-production --url %[1]s/api/production/mcp 添加连接；若仍未登录，再执行 codex mcp login pixelshort-production --scopes production,canvas:read,canvas:write,canvas:generate。其他宿主按自己的远程 HTTP MCP 添加及登录方式处理，请求所需作用域。检查实际授权状态，引导我在浏览器亲自选择个人或团队空间、读取/编辑/生成权限、有效期与累计额度。只读无需收费预算；每个生成空间分别计量，团队使用真实成员的团队账户。已有生产凭据不会自动扩权。已有手动 Bearer 配置时先说明并由我选择是否切换。不要一开始就要求 PIXELSHORT_PRODUCTION_TOKEN；不能自动打开浏览器时展示真实授权链接，不要声称授权成功。
3. 从清单下载并核对安装器大小与 installerSha256；用已校验安装器下载、校验包大小、SHA256、API 兼容范围并安装，读取 SKILL.md。安装器只写受管 Skill 目录，不自动改写宿主 MCP 配置。配套 Python 标准库客户端支持独立浏览器登录：python3 <安装路径>/scripts/pixelshort_production.py --site %[1]s login。优先用已登录 MCP；需要 REST 客户端时再单独登录，避免不必要的重复授权。无 Python 或宿主不支持自动安装时，说明准确阻塞点和最小手工步骤。
4. 仅当宿主不支持 OAuth 或我选择手动方式时，引导我打开 %[1]s/settings?section=production，在「有限生产授权」点击「创建生产 Token」，设置额度和有效期；Token 仅显示一次。使用宿主安全凭据、隐藏输入 token 子命令或 PIXELSHORT_PRODUCTION_TOKEN 环境变量保存。不要让我把密码或 Token 发进聊天，不要放入 URL、命令参数、Skill、Git 或输出。
5. 用真实 MCP 握手、tools/list、client_capabilities 和 client_workspaces 完成只读验收；有 production 权限时再调用 production_capabilities。画布工具必须明确 workspaceId（personal 或团队 ID）及 canvasId，业务参数放 arguments；先读真实 Schema。编辑复用最新快照和稳定幂等键；生成先 canvas_media_preview 或 canvas_text_preview，再用返回的 previewId/digest 调 canvas_media_start。REST 如已登录再用 status 检查。分别报告 Skill 安装路径与版本、宿主配置、空间及权限、授权、真实工具调用和当前会话加载结果。需要重启时明确说明，不把配置成功当连接成功。
6. 安装与连接不授权启动收费生成、自动批准审阅或扩大预算。后续可以提交故事、预检费用、按我确认的授权启动后台生产、查进度、处理审阅并下载成片。凭据与恢复记录保存在 Skill 目录外，使用 version/update 检查更新；到期重新登录，停用时在本站撤销。`, site)
}
