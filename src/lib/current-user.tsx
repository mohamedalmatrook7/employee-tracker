"use client";

import { createContext, useContext, type ReactNode } from "react";

import type { Profile } from "@/lib/database.types";

interface CurrentUserValue {
  profile: Profile;
  isAdmin: boolean;
}

const CurrentUserContext = createContext<CurrentUserValue | null>(null);

/**
 * Exposes the signed-in user's profile (and admin flag) to client components
 * — e.g. to hide add/edit/delete controls for the shared employees /
 * managements / schools lists from non-admins. Populated once, server-side,
 * from {@link requireUser} in the app layout.
 */
export function CurrentUserProvider({
  profile,
  children,
}: {
  profile: Profile;
  children: ReactNode;
}) {
  return (
    <CurrentUserContext.Provider
      value={{ profile, isAdmin: profile.role === "admin" }}
    >
      {children}
    </CurrentUserContext.Provider>
  );
}

export function useCurrentUser(): CurrentUserValue {
  const ctx = useContext(CurrentUserContext);
  if (!ctx) {
    throw new Error("useCurrentUser must be used within CurrentUserProvider");
  }
  return ctx;
}
