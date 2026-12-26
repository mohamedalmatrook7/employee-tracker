import {
  LayoutDashboard,
  ClipboardList,
  CalendarDays,
  Bell,
  Users,
  Building2,
  Inbox,
  School,
  UserCog,
  type LucideIcon,
} from "lucide-react";

export type NavLink = { href: string; labelKey: string; icon: LucideIcon };

export const NAV_LINKS: NavLink[] = [
  { href: "/dashboard", labelKey: "nav.dashboard", icon: LayoutDashboard },
  { href: "/incoming-cases", labelKey: "nav.incomingCases", icon: Inbox },
  { href: "/applications", labelKey: "nav.applications", icon: ClipboardList },
  { href: "/events", labelKey: "nav.events", icon: CalendarDays },
  { href: "/notices", labelKey: "nav.notices", icon: Bell },
  { href: "/employees", labelKey: "nav.employees", icon: Users },
  { href: "/managements", labelKey: "nav.managements", icon: Building2 },
];

export const ADMIN_NAV_LINKS: NavLink[] = [
  { href: "/schools", labelKey: "nav.schools", icon: School },
  { href: "/users", labelKey: "nav.users", icon: UserCog },
];
