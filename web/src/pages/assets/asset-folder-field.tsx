import { Button } from "antd";
import { FolderPlus } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Select } from "@/components/ui/base/select";

export type CreateFolder = (select: (id: string) => void) => void;

type FolderFieldProps = {
    id?: string;
    options: { label: string; value: string }[];
    value?: string;
    disabled?: boolean;
    onChange?: (id: string) => void;
    onCreate: CreateFolder;
};

export function AssetFolderField({ id, options, value, disabled, onChange, onCreate }: FolderFieldProps) {
    const { t } = useTranslation();
    const create = t("library.assets.folder.create");
    return (
        <div className="flex min-w-0 items-center gap-2">
            <Select id={id} aria-label={t("library.assets.batch.folder")} className="min-w-0 flex-1" showSearch={{ optionFilterProp: "label" }} options={options} value={value} disabled={disabled} onChange={onChange} />
            <Button disabled={disabled} title={create} aria-label={create} icon={<FolderPlus className="size-4" />} onClick={() => onChange && onCreate(onChange)} />
        </div>
    );
}
