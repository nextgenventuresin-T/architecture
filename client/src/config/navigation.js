import {
  Truck,
  LayoutDashboard,
  Building2,
  HardHat,
  Users,
  Hammer,
  Briefcase,
  Package,
  ShoppingCart,
  Warehouse,
  Wallet,
  UserCog,
  ClipboardCheck,
  FileBarChart,
  Bell,
  Settings,
  ShieldCheck,
  Store,
  UserCheck,
  CalendarCheck,
  CalendarClock,
  ClipboardList,
} from 'lucide-react';

/**
 * Single source of truth for the admin sidebar. Routes, labels, icons and
 * breadcrumbs all read from this list, so adding a module means adding one
 * entry here rather than editing several files.
 */
export const ADMIN_NAV = [
  { label: 'Dashboard', path: '/admin', icon: LayoutDashboard, end: true },
  { label: 'My Portal', path: '/admin/my-portal', icon: CalendarCheck },
  { label: 'Projects / Sites', path: '/admin/projects', icon: Building2 },
  { label: 'Daily Work Updates', path: '/admin/daily-work', icon: ClipboardList },
  { label: 'Clients', path: '/admin/clients', icon: Briefcase },
  { label: 'Trading Clients', path: '/admin/trading-clients', icon: ShoppingCart },
  { label: 'Contractors', path: '/admin/contractors', icon: HardHat },
  { label: 'Project Managers', path: '/admin/project-managers', icon: UserCheck },
  { label: 'Employees', path: '/admin/employees', icon: Users },
  { label: 'Labour Directory', path: '/admin/labour', icon: Hammer },
  { label: 'Vendors', path: '/admin/vendors', icon: Store },
  { label: 'Materials & Tools', path: '/admin/materials', icon: Package },
  { label: 'Procurement', path: '/admin/procurement', icon: ShoppingCart },
  { label: 'Warehouse', path: '/admin/warehouse', icon: Warehouse },
  { label: 'Material Movements', path: '/admin/material-movements', icon: Truck },
  { label: 'Finance', path: '/admin/finance', icon: Wallet },
  { label: 'HR', path: '/admin/hr', icon: UserCog },
  { label: 'Staff Attendance', path: '/admin/staff-attendance', icon: CalendarClock },
  { label: 'Approvals', path: '/admin/approvals', icon: ClipboardCheck, badgeKey: 'pendingApprovals' },
  { label: 'Reports', path: '/admin/reports', icon: FileBarChart },
  { label: 'Notifications', path: '/admin/notifications', icon: Bell, badgeKey: 'unreadNotifications' },
  { label: 'Settings', path: '/admin/settings', icon: Settings },
  { label: 'Users & Access', path: '/admin/users', icon: ShieldCheck },
];

/** Modules other than the dashboard itself, used to register placeholder routes. */
export const ADMIN_MODULES = ADMIN_NAV.filter((item) => !item.end);

export const findNavItem = (pathname) =>
  ADMIN_NAV.find((item) => (item.end ? item.path === pathname : pathname.startsWith(item.path)));
