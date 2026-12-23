import { memo, type RefObject } from "react";
import { useUiLocale } from "@hikoo-core/ai-weaver-ui/react";
import { badgeClassForKind, type CatalogItem } from "../hand-types.js";
import { t } from "../i18n.js";
import { ComboItemPreviewCard, type ComboPreviewEntry } from "./ComboItemPreview.js";

type ToolKind = "skill" | "mcp";

export interface ComboToolRowActions {
  toggle(key: string, checked: boolean): void;
  expand(kind: ToolKind, id: string): void;
  retry(kind: ToolKind, id: string): void;
  openDetail(kind: ToolKind, id: string): void;
}

export interface ComboToolRowProps {
  kind: ToolKind;
  item: CatalogItem;
  panelId: string;
  checked: boolean;
  expanded: boolean;
  entry: ComboPreviewEntry | undefined;
  actions: RefObject<ComboToolRowActions | null>;
}

/** One tool in a combination's checklist. Memoised: typing in the form leaves every row alone. */
export const ComboToolRow = memo(function ComboToolRow({
  kind,
  item,
  panelId,
  checked,
  expanded,
  entry,
  actions,
}: ComboToolRowProps) {
  useUiLocale();
  return (
    <div
      className="hand-combo-item"
      data-open={expanded ? "true" : "false"}
      data-combo-row={`${kind}:${item.id}`}
    >
      <div className={`sp-row sp-row--compact hand-combo-row${expanded ? " is-expanded" : ""}`}>
        <span className="sp-row-lead">
          <input
            type="checkbox"
            className="hand-combo-checkbox"
            checked={checked}
            aria-label={t("hand.combo.toggleCheck", "勾选 {name}", { name: item.title })}
            onChange={(e) =>
              actions.current?.toggle(
                `${kind === "skill" ? "tool-manager.skills" : "tool-manager.mcp"}|${item.id}`,
                e.target.checked,
              )
            }
          />
        </span>
        <button
          type="button"
          className="sp-row-main hand-combo-toggle"
          aria-expanded={expanded}
          aria-controls={panelId}
          onClick={() => actions.current?.expand(kind, item.id)}
        >
          <span className="sp-row-title">
            <span className="sp-row-name" title={item.title}>{item.title}</span>
          </span>
        </button>
        <span className="sp-row-aside">
          <span className={badgeClassForKind(kind)}>
            {kind === "skill" ? t("hand.kind.skill", "Skill") : t("hand.kind.mcp", "MCP")}
          </span>
        </span>
        <span className="sp-row-end">
          <button
            type="button"
            className="hand-combo-chev-btn"
            aria-expanded={expanded}
            aria-controls={panelId}
            aria-label={
              expanded
                ? t("hand.combo.collapseItem", "收起 {name}", { name: item.title })
                : t("hand.combo.expandItem", "展开 {name}", { name: item.title })
            }
            onClick={() => actions.current?.expand(kind, item.id)}
          >
            <svg className="hand-combo-chev" viewBox="0 0 16 16" aria-hidden="true">
              <path d="M4 6.5L8 10.5L12 6.5" />
            </svg>
          </button>
        </span>
      </div>
      <div id={panelId} className="hand-combo-acc-panel">
        <div className="hand-combo-acc-inner" inert={!expanded || undefined}>
          {(expanded || Boolean(entry)) && (
            <ComboItemPreviewCard
              kind={kind}
              item={item}
              entry={entry}
              onRetry={() => actions.current?.retry(kind, item.id)}
              onOpenDetail={() => actions.current?.openDetail(kind, item.id)}
            />
          )}
        </div>
      </div>
    </div>
  );
});

/** One checkbox of the create form's tool picker. `onToggle` must be stable. */
export const ToolCheckRow = memo(function ToolCheckRow({
  value,
  title,
  meta,
  checked,
  onToggle,
}: {
  value: string;
  title: string;
  meta: string;
  checked: boolean;
  onToggle: (value: string, checked: boolean) => void;
}) {
  return (
    <label className="hand-check-item">
      <input
        type="checkbox"
        value={value}
        checked={checked}
        onChange={(event) => onToggle(value, event.target.checked)}
      />
      <span className="hand-check-title">{title}</span>
      <span className="hand-check-meta">{meta}</span>
    </label>
  );
});
