import { Button, ConfirmDialog } from "@hikoo-core/ai-weaver-ui/react";
import { t } from "../i18n.js";
import type { DanglingCombinationCollision } from "../resource-identity-model.js";

export interface PendingDanglingCollision {
  resourceId: string;
  combinations: DanglingCombinationCollision[];
  suggestedId?: string;
}

export function DanglingCollisionDialog({
  collision,
  busy,
  onConfirm,
  onUseSuggested,
  onCancel,
}: {
  collision: PendingDanglingCollision | null;
  busy: boolean;
  onConfirm: (comboIds: string[]) => void;
  onUseSuggested: (suggestedId: string) => void;
  onCancel: () => void;
}) {
  return (
    <ConfirmDialog
      open={Boolean(collision)}
      title={t("hand.confirm.danglingTitle", "命中已有组合缺失引用")}
      text={
        collision ? (
          <>
            {t(
              "hand.confirm.danglingText",
              "资源 ID「{id}」命中工具组合「{combos}」中的缺失项，继续保存将自动接管该引用。",
              {
                id: collision.resourceId,
                combos: collision.combinations.map((c) => c.name).join("、"),
              },
            )}
            {collision.suggestedId && (
              <span className="hand-dangling-alt-row">
                <Button
                  size="small"
                  variant="quiet"
                  data-action="use-suggested-resource-id"
                  disabled={busy}
                  onClick={() => onUseSuggested(collision.suggestedId!)}
                >
                  {t("hand.action.useSuggestedId", "改用新 ID「{id}」", { id: collision.suggestedId })}
                </Button>
              </span>
            )}
          </>
        ) : undefined
      }
      confirmLabel={t("hand.action.confirmAttach", "确认并保存")}
      busy={busy}
      onCancel={onCancel}
      onConfirm={() => {
        if (collision) onConfirm(collision.combinations.map((c) => c.id));
      }}
    />
  );
}
