"use client";

import Link from "next/link";

import { useI18n } from "@/lib/i18n/provider";

type Row = {
  name: string;
  managementName: string | null;
  total: number;
};

export function IncomingCasesBreakdown({ data }: { data: Row[] }) {
  const { t } = useI18n();

  if (data.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">{t("dashboard.noCasesYet")}</p>
    );
  }

  const max = Math.max(...data.map((r) => r.total), 1);

  return (
    <div className="space-y-3">
      {data.map((row) => {
        const width = (row.total / max) * 100;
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
            <div className="h-3 w-full overflow-hidden rounded-full bg-muted">
              <div className="h-full bg-sky-600" style={{ width: `${width}%` }} />
            </div>
          </div>
        );

        return row.managementName ? (
          <Link
            key={row.name}
            href={`/incoming-cases?management=${encodeURIComponent(row.managementName)}`}
            className="block rounded-md transition-opacity hover:opacity-80"
          >
            {content}
          </Link>
        ) : (
          <div key={row.name}>{content}</div>
        );
      })}
    </div>
  );
}
