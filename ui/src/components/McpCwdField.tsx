import { Button, DirectoryPickerField, Field, useUiLocale } from "@hikoo-core/ai-weaver-ui/react";
import { hasCommandWhitespace, splitStdioCommandLine } from "../hand-validation.js";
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
        placeholder={t("hand.form.cwdPlaceholder", "留空默认当前目录，或点击右侧选择文件夹")}
        chooseLabel={t("hand.form.chooseFolder", "选择文件夹")}
        disabled={disabled}
        onChange={onChange}
      />
    </Field>
  );
}

export function McpStdioSplitBar({
  command,
  argsText,
  onSplit,
}: {
  command: string;
  argsText: string;
  onSplit: (next: { command: string; argsText: string }) => void;
}) {
  if (!hasCommandWhitespace(command)) return null;
  const split = splitStdioCommandLine(command, argsText);
  return (
    <div className="hand-cmd-split-bar" role="status">
      <span>
        {split
          ? t(
              "hand.form.commandWhitespaceHint",
              "可执行命令包含空格，请仅填程序名（如 npx、uvx），参数请放入下方「启动参数」栏。",
            )
          : t(
              "hand.form.commandSplitManualHint",
              "命令行含引号或反斜杠，无法自动拆分，请将程序名与各启动参数手动分行填入下方「启动参数」栏。",
            )}
      </span>
      {split && (
        <Button size="small" variant="primary" onClick={() => onSplit({ command: split.command, argsText: split.argsText })}>
          {t("hand.form.splitCommandArgs", "一键拆分参数到启动参数栏")}
        </Button>
      )}
    </div>
  );
}
