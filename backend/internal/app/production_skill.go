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

var productionSkillOnce sync.Once
var productionSkillData []byte
var productionSkillRelease ProductionSkillManifest
var productionSkillError error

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
	productionSkillOnce.Do(func() {
		var names []string
		productionSkillError = fs.WalkDir(productionSkillFS, "production_skill", func(path string, d fs.DirEntry, err error) error {
			if err == nil && !d.IsDir() {
				names = append(names, path)
			}
			return err
		})
		if productionSkillError != nil {
			return
		}
		sort.Strings(names)
		var buf bytes.Buffer
		w := zip.NewWriter(&buf)
		for _, name := range names {
			data, err := productionSkillFS.ReadFile(name)
			if err != nil {
				productionSkillError = err
				return
			}
			if err = writeProductionSkillMember(w, "pixelshort-production/"+strings.TrimPrefix(name, "production_skill/"), data); err != nil {
				productionSkillError = err
				return
			}
		}
		for _, guideID := range model.PlatformGuideSkillIDs {
			productionSkillError = fs.WalkDir(builtin.FS, guideID, func(guidePath string, item fs.DirEntry, walkErr error) error {
				if walkErr != nil || item.IsDir() {
					return walkErr
				}
				data, err := builtin.FS.ReadFile(guidePath)
				if err != nil {
					return err
				}
				return writeProductionSkillMember(w, "pixelshort-production/guides/"+guidePath, data)
			})
			if productionSkillError != nil {
				return
			}
		}
		if err := w.Close(); err != nil {
			productionSkillError = err
			return
		}
		installer, err := ProductionSkillInstaller()
		if err != nil {
			productionSkillError = err
			return
		}
		productionSkillData = buf.Bytes()
		digest := fmt.Sprintf("%x", sha256.Sum256(productionSkillData))
		version := digest[:16]
		productionSkillRelease = ProductionSkillManifest{Name: "pixelshort-production", Version: version, ServerVersion: buildinfo.Current().Version, APIVersion: 1, MinAPIVersion: 1, MaxAPIVersion: 1, SHA256: digest, Size: len(productionSkillData), DownloadURL: "/api/production/skill/releases/" + version + ".zip", InstallerURL: "/api/production/skill/install.py", InstallerSHA256: fmt.Sprintf("%x", sha256.Sum256(installer)), InstallerSize: len(installer)}
	})
	return productionSkillRelease, bytes.Clone(productionSkillData), productionSkillError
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
	return fmt.Sprintf(`请为当前 Agent 安装本站 pixelshort-production Skill 并配置生产 MCP。站点：%s；MCP：%s/api/production/mcp；Skill 清单：%s/api/production/skill/latest；无凭据安装客户端：%s/api/production/skill/install.py。
先识别真实宿主与 Skill 目录，复用同站点配置，保留其他连接；同名不同站点使用独立名称。读取清单和安装器并校验 installerSha256，再下载、校验 API 兼容范围、大小和 SHA256 后安装，读取 SKILL.md。安装器只写自身受管目录，不自动改写宿主 MCP 配置；不能自动注册时说明最小手工步骤。
本期仅支持有限生产 Bearer Token，尚未提供生产 MCP OAuth。使用宿主安全凭据、隐藏输入或 PIXELSHORT_PRODUCTION_TOKEN 环境变量；不要将密码或 Token 放进聊天、URL、命令参数或 Skill。安装只授权接入与只读验证，不授权收费生成、审阅或扩大预算。
使用真实 MCP 握手、工具发现及 production_capabilities 做只读验证，并用 REST status 检查权限。分别报告包安装、宿主配置、授权、真实连接和当前会话加载结果；需要重启时明确说明。保留独立凭据和运行恢复状态，后续使用 version/update 检查更新。`, site, site, site, site)
}
