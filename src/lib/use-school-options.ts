"use client";

import { useEffect, useState } from "react";

import { createClient } from "@/lib/supabase/client";

// Unique channel name per hook instance so mounted dialogs don't clash.
let channelSeq = 0;

/**
 * The shared, live list of school names offered in every school picker.
 * Schools are a shared reference list (like employees and managements):
 * every active user can read it, but only the admin can add to it. Reads run
 * as the signed-in user via the session client, subject to RLS.
 */
export function useSchoolOptions() {
  const [schools, setSchools] = useState<string[]>([]);

  useEffect(() => {
    const supabase = createClient();
    let active = true;

    async function refresh() {
      const { data } = await supabase
        .from("schools")
        .select("name")
        .order("name");
      if (!active) return;
      setSchools(
        (data ?? [])
          .map((row) => row.name)
          .sort((a, b) => a.localeCompare(b, "ar"))
      );
    }

    refresh();
    let timer: ReturnType<typeof setTimeout> | null = null;
    const schedule = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(refresh, 200);
    };

    const channel = supabase
      .channel(`school-options-${channelSeq++}`)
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

  return schools;
}
