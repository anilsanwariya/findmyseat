import { Button } from "@/components/ui/button";

/** "Show N more" under a list drawn a page at a time (see useVisibleRows). */
export function ShowMoreButton({
  remaining,
  pageSize = 100,
  onClick,
}: {
  remaining: number;
  pageSize?: number;
  onClick: () => void;
}) {
  if (remaining <= 0) return null;
  return (
    <div className="flex justify-center pt-3">
      <Button variant="outline" className="h-10 border-panel-border" onClick={onClick}>
        Show {Math.min(remaining, pageSize)} more ({remaining} left)
      </Button>
    </div>
  );
}

/** Loading or failed state for a list, so "nothing here" is only shown when it's true. */
export function ListStatus({
  loading,
  error,
  onRetry,
  what,
}: {
  loading: boolean;
  error: boolean;
  onRetry: () => void;
  what: string;
}) {
  if (error) {
    return (
      <div className="rounded-lg border border-rose/30 bg-rose/5 p-4 text-center text-sm text-rose">
        Couldn't load {what}.{" "}
        <button type="button" className="underline" onClick={onRetry}>
          Try again
        </button>
      </div>
    );
  }
  if (loading) {
    return <p className="py-8 text-center text-sm text-muted-foreground">Loading {what}…</p>;
  }
  return null;
}
