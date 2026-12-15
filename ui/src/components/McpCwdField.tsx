import { DirectoryPickerField, Field, useUiLocale } from "@hikoo-core/ai-weaver-ui/react";
import { t } from "../i18n.js";

export interface McpCwdFieldProps {
  id: string;
  name?: string;
  value: string;
  disabled?: boolean;
  onChange: (next: string) => void;
}

export function McpCwdField({ id, name, value, disabled = false, onChange }: McpCwdFieldProps) {
  useUiLocale();

  return (
    <Field label={t("hand.form.cwd", "工作目录（绝对路径，可选）")} htmlFor={id}>
      <DirectoryPickerField
        id={id}
        name={name}
        value={value}
        title={t("hand.form.cwdTitle", "选择工作目录")}
        placeholder="/path/to/dir"
        chooseLabel={t("hand.form.chooseFolder", "选择文件夹")}
        disabled={disabled}
        onChange={onChange}
      />
    </Field>
  );
}
