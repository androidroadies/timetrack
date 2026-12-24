import {
  Activity,
  BarChart3,
  Bell,
  BellRing,
  CalendarCheck,
  CalendarClock,
  CalendarCog,
  CalendarDays,
  CalendarOff,
  Clock,
  Coffee,
  FileBarChart2,
  FileCheck2,
  FileClock,
  FileSpreadsheet,
  FolderOpen,
  Images,
  LayoutDashboard,
  MessageSquare,
  MessageSquareText,
  Monitor,
  MonitorCog,
  Network,
  Settings,
  ShieldAlert,
  Timer,
  Users,
  UsersRound,
} from 'lucide-react';
import type { NavGroupConfig, NavVisibilityContext } from './types';

export const ADMIN_NAV_GROUPS: NavGroupConfig[] = [
  {
    id: 'general',
    label: 'GENERAL',
    order: 1,
    items: [
      {
        id: 'Overview',
        label: 'Overview',
        icon: LayoutDashboard,
        order: 1,
      },
    ],
  },
  {
    id: 'workforce',
    label: 'WORKFORCE MANAGEMENT',
    order: 2,
    items: [
      {
        id: 'Employees',
        label: 'Employees',
        icon: Users,
        order: 1,
      },
      {
        id: 'Teams',
        label: 'Teams',
        icon: Network,
        order: 2,
      },
      {
        id: 'Work Schedule',
        label: 'Work Schedule',
        icon: CalendarClock,
        order: 3,
        requiredRoles: ['admin'],
      },
      {
        id: 'Attendance',
        label: 'Attendance',
        icon: CalendarCheck,
        order: 4,
        requiredRoles: ['admin'],
      },
      {
        id: 'Breaks',
        label: 'Breaks',
        icon: Coffee,
        order: 5,
        requiredRoles: ['admin'],
      },
      {
        id: 'Leaves',
        label: 'Leaves',
        icon: CalendarOff,
        order: 6,
        requiredRoles: ['admin'],
      },
    ],
  },
  {
    id: 'monitoring',
    label: 'ACTIVITY MONITORING',
    order: 3,
    items: [
      {
        id: 'Devices',
        label: 'Devices',
        icon: Monitor,
        order: 1,
      },
      {
        id: 'Timeline',
        label: 'Timeline',
        icon: Activity,
        order: 2,
      },
      {
        id: 'Gallery',
        label: 'Gallery',
        icon: Images,
        order: 3,
      },
      {
        id: 'Alerts',
        label: 'Alerts',
        icon: Bell,
        order: 4,
      },
    ],
  },
  {
    id: 'communication',
    label: 'COMMUNICATION',
    order: 4,
    requiredRoles: ['admin'],
    // Hidden on request. Remove this line to bring the section and its pages back.
    visible: () => false,
    items: [
      {
        id: 'Chat Overview',
        label: 'Chat Overview',
        icon: MessageSquare,
        order: 1,
      },
      {
        id: 'Groups',
        label: 'Groups',
        icon: UsersRound,
        order: 2,
      },
      {
        id: 'Shared Files',
        label: 'Shared Files',
        icon: FolderOpen,
        order: 3,
      },
    ],
  },
  {
    id: 'reports_audit',
    label: 'REPORTS & AUDIT',
    order: 5,
    items: [
      {
        id: 'Reports',
        label: 'Reports',
        icon: BarChart3,
        order: 1,
        children: [
          {
            id: 'Reports/Daily Attendance',
            label: 'Daily Attendance',
            icon: FileCheck2,
            order: 1,
            requiredRoles: ['admin'],
          },
          {
            id: 'Reports/Monthly Attendance',
            label: 'Monthly Attendance',
            icon: CalendarDays,
            order: 2,
            requiredRoles: ['admin'],
          },
          {
            id: 'Reports/Check-In / Check-Out',
            label: 'Check-In / Check-Out Report',
            icon: FileClock,
            order: 3,
            requiredRoles: ['admin'],
          },
          {
            id: 'Reports/Working Hours',
            label: 'Working Hours Report',
            icon: Clock,
            order: 4,
          },
          {
            id: 'Reports/Break Report',
            label: 'Break Report',
            icon: Coffee,
            order: 5,
            requiredRoles: ['admin'],
          },
          {
            id: 'Reports/Leave Report',
            label: 'Leave Report',
            icon: FileSpreadsheet,
            order: 6,
            requiredRoles: ['admin'],
          },
          {
            id: 'Reports/Overtime Report',
            label: 'Overtime Report',
            icon: Timer,
            order: 7,
            requiredRoles: ['admin'],
          },
          {
            id: 'Audit log',
            label: 'Employee Audit',
            icon: ShieldAlert,
            order: 8,
          },
        ],
      },
    ],
  },
  {
    id: 'configuration',
    label: 'CONFIGURATION',
    order: 6,
    items: [
      {
        id: 'Settings',
        label: 'Settings',
        icon: Settings,
        order: 1,
        children: [
          {
            id: 'Settings/Monitoring',
            label: 'Monitoring Settings',
            icon: MonitorCog,
            order: 1,
            requiredRoles: ['admin'],
          },
          {
            id: 'Attendance Settings',
            label: 'Attendance Policy',
            icon: CalendarCog,
            order: 2,
            requiredRoles: ['admin'],
          },
          {
            id: 'Settings/Breaks',
            label: 'Break Settings',
            icon: Coffee,
            order: 3,
            requiredRoles: ['admin'],
          },
          {
            id: 'Settings/Leave Types',
            label: 'Leave Types',
            icon: CalendarOff,
            order: 4,
            requiredRoles: ['admin'],
          },
          {
            id: 'Settings/Alert Rules',
            label: 'Alert Rules',
            icon: BellRing,
            order: 5,
          },
          {
            id: 'Chat Settings',
            label: 'Chat Settings',
            icon: MessageSquareText,
            order: 6,
            requiredRoles: ['admin'],
          },
        ],
      },
    ],
  },
];

export function filterNavGroups(
  groups: NavGroupConfig[],
  ctx: NavVisibilityContext
): NavGroupConfig[] {
  const hasRole = (required?: string[]) => {
    if (!required || required.length === 0) return true;
    if (ctx.isSuperAdmin) return true;
    return required.includes(ctx.role);
  };

  return [...groups]
    .sort((a, b) => a.order - b.order)
    .filter((group) => hasRole(group.requiredRoles) && (group.visible ? group.visible(ctx) : true))
    .map((group) => {
      const items = [...group.items]
        .sort((a, b) => a.order - b.order)
        .filter((item) => hasRole(item.requiredRoles) && (item.visible ? item.visible(ctx) : true))
        .map((item) => {
          if (!item.children) return item;
          const children = [...item.children]
            .sort((a, b) => a.order - b.order)
            .filter((child) => hasRole(child.requiredRoles) && (child.visible ? child.visible(ctx) : true));
          return { ...item, children };
        })
        .filter((item) => !item.children || item.children.length > 0);

      return { ...group, items };
    })
    .filter((group) => group.items.length > 0);
}
