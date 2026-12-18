import { useId, useState } from "react";
import { App, Button, Input } from "antd";
import { ChevronDown, Copy } from "lucide-react";

export function ProductionInstallPrompt({ prompt }: { prompt: string }) {
    const { message } = App.useApp();
    const [expanded, setExpanded] = useState(false);
    const promptId = useId();
    const copy = async () => {
        try {
            await navigator.clipboard.writeText(prompt);
            message.success("已复制安装提示词");
        } catch {
            setExpanded(true);
            message.warning("剪贴板不可用，请选中下方完整提示词手动复制");
        }
    };
    return (
        <div className="production-install">
            <div className="production-actions">
                <Button type="primary" icon={<Copy size={15} aria-hidden />} onClick={() => void copy()} disabled={!prompt}>
                    复制 Agent 安装提示词
                </Button>
                <Button type="text" aria-expanded={expanded} aria-controls={promptId} onClick={() => setExpanded(!expanded)} icon={<ChevronDown size={15} aria-hidden className={expanded ? "rotate-180" : ""} />}>
                    {expanded ? "收起安装提示词" : "查看安装提示词"}
                </Button>
            </div>
            {expanded && <Input.TextArea id={promptId} readOnly aria-label="Agent 安装提示词" value={prompt} autoSize={{ minRows: 5, maxRows: 12 }} />}
        </div>
    );
}
