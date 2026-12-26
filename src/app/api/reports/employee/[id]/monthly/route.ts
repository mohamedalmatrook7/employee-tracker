import { NextResponse, type NextRequest } from "next/server";
import { renderToBuffer } from "@react-pdf/renderer";

import { requireUser } from "@/lib/auth";
import {
  formatDateTimeAr,
  formatMonthLabelAr,
  currentMonthISO,
} from "@/lib/format";
import { EmployeeMonthlyReport } from "@/lib/pdf/documents";
import { pdfDisposition, excelDisposition } from "@/lib/pdf/filename";
import { buildEmployeeWorkbook } from "@/lib/excel/workbooks";
import type { Application } from "@/lib/database.types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Returns [firstDay, firstDayOfNextMonth) as YYYY-MM-DD strings.
function monthRange(month: string): { start: string; endExclusive: string } {
  const [y, m] = month.split("-").map(Number);
  const pad = (n: number) => String(n).padStart(2, "0");
  const start = `${y}-${pad(m)}-01`;
  const ny = m === 12 ? y + 1 : y;
  const nm = m === 12 ? 1 : m + 1;
  const endExclusive = `${ny}-${pad(nm)}-01`;
  return { start, endExclusive };
}

export async function GET(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  const { supabase, profile } = await requireUser();

  // Validate the requested month; fall back to the current month.
  const raw = request.nextUrl.searchParams.get("month") ?? "";
  const month = /^\d{4}-\d{2}$/.test(raw) ? raw : currentMonthISO();
  const { start, endExclusive } = monthRange(month);

  const { data: employee } = await supabase
    .from("employees")
    .select("*")
    .eq("id", params.id)
    .maybeSingle();

  if (!employee) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  // Fetch all of the employee's applications, then narrow to the selected
  // month in JS. We deliberately avoid a chained .gte()/.lt() range filter on
  // application_date here: under the service-role client that range filter
  // silently drops matching rows (even rows sharing an in-range date), so it
  // returned only 1 of 4 August applications. application_date is an ISO
  // "YYYY-MM-DD" string, so lexical comparison against start/endExclusive is
  // an exact date comparison.
  const { data: allApps } = await supabase
    .from("applications")
    .select("*")
    .eq("employee_id", params.id)
    .order("application_date", { ascending: true });

  const applications = ((allApps ?? []) as Application[]).filter(
    (a) => a.application_date >= start && a.application_date < endExclusive
  );

  const monthLabel = formatMonthLabelAr(month);
  const generatedOn = formatDateTimeAr(new Date());
  const format = request.nextUrl.searchParams.get("format") === "xlsx" ? "xlsx" : "pdf";

  if (format === "xlsx") {
    const workbook = buildEmployeeWorkbook({
      employeeName: employee.name,
      position: employee.position,
      email: employee.email,
      heading: monthLabel,
      apps: applications,
      generatedOn,
    });
    const buffer = await workbook.xlsx.writeBuffer();
    return new NextResponse(new Uint8Array(buffer), {
      status: 200,
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": excelDisposition(`${employee.name} - ${monthLabel}`),
        "Cache-Control": "no-store",
      },
    });
  }

  const buffer = await renderToBuffer(
    EmployeeMonthlyReport({
      employeeName: employee.name,
      position: employee.position,
      email: employee.email,
      monthLabel,
      apps: applications,
      generatedOn,
      preparedByName: profile.full_name ?? "",
    })
  );

  const disposition = pdfDisposition(`${employee.name} - ${monthLabel}`);

  return new NextResponse(new Uint8Array(buffer), {
    status: 200,
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": disposition,
      "Cache-Control": "no-store",
    },
  });
}
