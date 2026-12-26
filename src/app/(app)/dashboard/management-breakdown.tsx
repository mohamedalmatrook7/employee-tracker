"use client";

import Link from "next/link";

import { useI18n } from "@/lib/i18n/provider";

type Row = {
  name: string;
  managementName: string | null;
  pending: number;
  done: number;
  total: number;
};

export function ManagementBreakdown({ data }: { data: Row[] }) {
  const { t } = useI18n();

  if (data.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">{t("dashboard.noAppsYet")}</p>
    );
  }

  const max = Math.max(...data.map((r) => r.total), 1);

  return (
    <div className="space-y-4">
      {/* Horizontal bars: each row's own width scales with its share of the
          max, so long department names never need to squeeze into a fixed
          column — they wrap onto their own line above the bar instead. */}
      <div className="space-y-3">
        {data.map((row) => {
          const pendingWidth = (row.pending / max) * 100;
          const doneWidth = (row.done / max) * 100;
          const content = (
            <div className="space-y-1">
              <div className="flex items-baseline justify-between gap-2">
                <span className="min-w-0 break-words text-xs text-muted-foreground">
                  {row.name}
                </span>
                <span className="shrink-0 text-xs font-semibold tabular-nums">
                  {row.total}
                </span>
              </div>
              <div className="flex h-3 w-full overflow-hidden rounded-full bg-muted">
                <div className="h-full bg-green-600" style={{ width: `${doneWidth}%` }} />
                <div className="h-full bg-amber-500" style={{ width: `${pendingWidth}%` }} />
              </div>
            </div>
          );

          return row.managementName ? (
            <Link
              key={row.name}
              href={`/applications?management=${encodeURIComponent(row.managementName)}`}
              className="block rounded-md transition-opacity hover:opacity-80"
            >
              {content}
            </Link>
          ) : (
            <div key={row.name}>{content}</div>
          );
        })}
      </div>

      <div className="flex items-center gap-4 text-xs text-muted-foreground">
        <span className="flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-full bg-amber-500" />
          {t("common.pending")}
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-full bg-green-600" />
          {t("common.done")}
        </span>
      </div>
    </div>
  );
}
