"use client";

import { useEffect, useState } from "react";

import { createClient } from "@/lib/supabase/client";
import type { School } from "@/lib/database.types";

let channelSeq = 0;

/**
 * Live, realtime list of schools (the shared reference list). Returns `null`
 * while first loading.
 */
export function useSchools() {
  const [rows, setRows] = useState<School[] | null>(null);

  useEffect(() => {
    const supabase = createClient();
    let active = true;

    async function refresh() {
      const { data } = await supabase.from("schools").select("*").order("name");
      if (!active) return;
      setRows(data ?? []);
    }

    refresh();
    let timer: ReturnType<typeof setTimeout> | null = null;
    const schedule = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(refresh, 200);
    };

    const channel = supabase
      .channel(`schools-${channelSeq++}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "schools" },
        schedule
      )
      .subscribe();

    return () => {
      active = false;
      if (timer) clearTimeout(timer);
      supabase.removeChannel(channel);
    };
  }, []);

  return rows;
}
