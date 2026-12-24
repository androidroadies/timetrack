import type { LucideIcon } from 'lucide-react';

export type AdminRoute =
  | 'Overview'
  | 'Employees'
  | 'Teams'
  | 'Work Schedule'
  | 'Attendance'
  | 'Breaks'
  | 'Leaves'
  | 'Devices'
  | 'Timeline'
  | 'Gallery'
  | 'Alerts'
  | 'Reports'
  | 'Reports/Daily Attendance'
  | 'Reports/Monthly Attendance'
  | 'Reports/Check-In / Check-Out'
  | 'Reports/Working Hours'
  | 'Reports/Break Report'
  | 'Reports/Leave Report'
  | 'Reports/Overtime Report'
  | 'Audit log'
  | 'Chat Overview'
  | 'Groups'
  | 'Shared Files'
  | 'Settings'
  | 'Settings/Monitoring'
  | 'Settings/Breaks'
  | 'Settings/Leave Types'
  | 'Settings/Alert Rules'
  | 'Attendance Settings'
  | 'Chat Settings';

export type UserRole = 'super_admin' | 'admin' | 'manager' | 'employee' | string;

export interface NavSubItemConfig {
  id: AdminRoute;
  label: string;
  icon: LucideIcon;
  order: number;
  requiredRoles?: UserRole[];
  visible?: (ctx: NavVisibilityContext) => boolean;
}

export interface NavItemConfig {
  id: AdminRoute;
  label: string;
  icon: LucideIcon;
  order: number;
  requiredRoles?: UserRole[];
  visible?: (ctx: NavVisibilityContext) => boolean;
  children?: NavSubItemConfig[];
}

export interface NavGroupConfig {
  id: string;
  label: string;
  order: number;
  requiredRoles?: UserRole[];
  visible?: (ctx: NavVisibilityContext) => boolean;
  items: NavItemConfig[];
}

export interface NavVisibilityContext {
  role: UserRole;
  isSuperAdmin: boolean;
  hasOrganization: boolean;
}
