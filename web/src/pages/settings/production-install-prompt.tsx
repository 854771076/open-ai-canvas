import { App, Button, Input } from "antd";

export function ProductionInstallPrompt({ prompt }: { prompt: string }) {
    const { message } = App.useApp();
    const copy = async () => {
        try {
            await navigator.clipboard.writeText(prompt);
            message.success("已复制安装提示词");
        } catch {
            message.warning("剪贴板不可用，请选中下方完整提示词手动复制");
        }
    };
    return (
        <>
            <Button onClick={() => void copy()} disabled={!prompt}>
                复制 Agent 安装提示词
            </Button>
            <Input.TextArea readOnly aria-label="Agent 安装提示词" value={prompt} autoSize={{ minRows: 5, maxRows: 12 }} />
        </>
    );
}
