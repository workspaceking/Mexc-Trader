// Persistent banner — read once before placing a trade.
// Lives as a grep-able constant so the disclaimer can't be quietly edited out.
export const ONBOARDING_COPY =
  "This is not edge. This is discipline. The engine will close at SL — that's the feature, not the bug. If your trade selection has no edge, this app will lose money in a disciplined, orderly way.";

export function OnboardingNote() {
  return (
    <div className="rounded-lg border border-border bg-panel p-4 text-sm text-muted">
      <strong className="text-text">Read this.</strong> {ONBOARDING_COPY}
    </div>
  );
}
