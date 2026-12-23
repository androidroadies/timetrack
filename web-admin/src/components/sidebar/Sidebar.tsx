import {
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  LogOut,
  Moon,
  Sun,
} from 'lucide-react';
import type {
  AdminRoute,
  NavGroupConfig,
  NavItemConfig,
  NavSubItemConfig,
} from './types';

const EXPANDED_GROUPS_KEY = 'skytrack.sidebarExpandedGroups';

export function readExpandedGroups(): Record<string, boolean> {
  try {
    const raw = localStorage.getItem(EXPANDED_GROUPS_KEY);
    if (!raw) return { Reports: true };
    const parsed = JSON.parse(raw) as Record<string, boolean>;
    return typeof parsed === 'object' && parsed !== null ? parsed : { Reports: true };
  } catch {
    return { Reports: true };
  }
}

export function saveExpandedGroups(groups: Record<string, boolean>): void {
  try {
    localStorage.setItem(EXPANDED_GROUPS_KEY, JSON.stringify(groups));
  } catch {
    // ignore storage errors
  }
}

export function SidebarCollapseButton({
  pinned,
  onToggle,
}: {
  pinned: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      className="sidebar-pin-btn"
      onClick={onToggle}
      title={pinned ? 'Collapse sidebar' : 'Pin sidebar open'}
      aria-label={pinned ? 'Collapse sidebar' : 'Pin sidebar open'}
      aria-pressed={pinned}
    >
      {pinned ? <ChevronLeft size={14} strokeWidth={2} /> : <ChevronRight size={14} strokeWidth={2} />}
    </button>
  );
}

export function SidebarHeader({
  logoSrc,
  title,
  subtitle,
}: {
  logoSrc: string;
  title: string;
  subtitle: string;
}) {
  return (
    <div className="sidebar-brand">
      <img src={logoSrc} alt={title} className="brand-logo" />
      <div>
        <strong>{title}</strong>
        <small>{subtitle}</small>
      </div>
    </div>
  );
}

export function SidebarGroupLabel({ label }: { label: string }) {
  return <div className="sidebar-group-label">{label}</div>;
}

export function SidebarSubMenuItem({
  item,
  active,
  onSelect,
}: {
  item: NavSubItemConfig;
  active: boolean;
  onSelect: (route: AdminRoute) => void;
}) {
  const Icon = item.icon;
  return (
    <button
      type="button"
      className={`nav-subitem ${active ? 'active' : ''}`}
      aria-current={active ? 'page' : undefined}
      onClick={() => onSelect(item.id)}
      title={item.label}
    >
      <Icon size={15} strokeWidth={1.85} />
      <span>{item.label}</span>
    </button>
  );
}

export function SidebarSubMenu({
  item,
  activeRoute,
  expanded,
  collapsed,
  onToggle,
  onSelect,
}: {
  item: NavItemConfig;
  activeRoute: AdminRoute;
  expanded: boolean;
  collapsed: boolean;
  onToggle: () => void;
  onSelect: (route: AdminRoute) => void;
}) {
  const Icon = item.icon;
  const children = item.children ?? [];
  const hasActiveChild = children.some((c) => c.id === activeRoute);
  const [popoverOpen, setPopoverOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!collapsed) setPopoverOpen(false);
  }, [collapsed]);

  useEffect(() => {
    if (!popoverOpen) return;
    function handleOutside(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setPopoverOpen(false);
      }
    }
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [popoverOpen]);

  return (
    <div
      ref={containerRef}
      className="sidebar-submenu-wrapper"
      onMouseEnter={() => { if (collapsed) setPopoverOpen(true); }}
      onMouseLeave={() => { if (collapsed) setPopoverOpen(false); }}
    >
      <button
        type="button"
        className={`nav-item nav-item-parent ${hasActiveChild ? 'has-active-child' : ''}`}
        aria-expanded={collapsed ? popoverOpen : expanded}
        aria-haspopup={collapsed ? 'menu' : undefined}
        title={item.label}
        onClick={() => {
          if (collapsed) {
            setPopoverOpen((prev) => !prev);
          } else {
            onToggle();
          }
        }}
      >
        <span className="nav-item-main">
          <Icon size={17} strokeWidth={1.85} />
          <span>{item.label}</span>
        </span>
        <span className="nav-item-chevron" aria-hidden="true">
          {expanded ? <ChevronDown size={14} strokeWidth={1.85} /> : <ChevronRight size={14} strokeWidth={1.85} />}
        </span>
      </button>

      {!collapsed && expanded && (
        <div className="sidebar-submenu" role="group" aria-label={`${item.label} submenu`}>
          {children.map((child) => (
            <SidebarSubMenuItem
              key={child.id}
              item={child}
              active={activeRoute === child.id}
              onSelect={onSelect}
            />
          ))}
        </div>
      )}

      {collapsed && popoverOpen && (
        <div className="sidebar-popover" role="menu" aria-label={item.label}>
          <div className="sidebar-popover-title">{item.label}</div>
          {children.map((child) => {
            const ChildIcon = child.icon;
            const active = activeRoute === child.id;
            return (
              <button
                key={child.id}
                type="button"
                role="menuitem"
                className={`sidebar-popover-item ${active ? 'active' : ''}`}
                onClick={() => {
                  onSelect(child.id);
                  setPopoverOpen(false);
                }}
              >
                <ChildIcon size={14} strokeWidth={1.85} />
                <span>{child.label}</span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function SidebarMenuItem({
  item,
  active,
  onSelect,
}: {
  item: NavItemConfig;
  active: boolean;
  onSelect: (route: AdminRoute) => void;
}) {
  const Icon = item.icon;
  return (
    <button
      type="button"
      className={`nav-item ${active ? 'active' : ''}`}
      aria-current={active ? 'page' : undefined}
      title={item.label}
      onClick={() => onSelect(item.id)}
    >
      <Icon size={17} strokeWidth={1.85} />
      <span>{item.label}</span>
    </button>
  );
}

export function SidebarGroup({
  group,
  activeRoute,
  expandedGroups,
  collapsed,
  onToggleGroup,
  onSelectRoute,
}: {
  group: NavGroupConfig;
  activeRoute: AdminRoute;
  expandedGroups: Record<string, boolean>;
  collapsed: boolean;
  onToggleGroup: (groupId: string) => void;
  onSelectRoute: (route: AdminRoute) => void;
}) {
  return (
    <div className="sidebar-group">
      <SidebarGroupLabel label={group.label} />
      <div className="sidebar-group-items">
        {group.items.map((item) => {
          if (item.children && item.children.length > 0) {
            return (
              <SidebarSubMenu
                key={item.id}
                item={item}
                activeRoute={activeRoute}
                expanded={Boolean(expandedGroups[item.id])}
                collapsed={collapsed}
                onToggle={() => onToggleGroup(item.id)}
                onSelect={onSelectRoute}
              />
            );
          }
          return (
            <SidebarMenuItem
              key={item.id}
              item={item}
              active={activeRoute === item.id}
              onSelect={onSelectRoute}
            />
          );
        })}
      </div>
    </div>
  );
}

export function SidebarFooter({
  theme,
  onToggleTheme,
  userName,
  userEmail,
  onLogout,
  busy,
}: {
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
  userName: string;
  userEmail: string;
  onLogout: () => void;
  busy?: boolean;
}) {
  return (
    <div className="sidebar-footer">
      <button
        type="button"
        className="theme-switch"
        onClick={onToggleTheme}
        aria-label="Toggle color theme"
        title={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
      >
        <span className="theme-switch-label">
          {theme === 'dark' ? <Moon size={15} strokeWidth={1.85} /> : <Sun size={15} strokeWidth={1.85} />}
          <span>{theme === 'dark' ? 'Dark theme' : 'Light theme'}</span>
        </span>
        <span className="muted" style={{ fontSize: 11 }}>Switch</span>
      </button>

      <div className="account-card">
        <div className="account-meta">
          <strong>{userName}</strong>
          <small>{userEmail}</small>
        </div>
        <button
          type="button"
          className="signout-btn"
          onClick={onLogout}
          disabled={busy}
          title="Sign out"
        >
          <LogOut size={14} strokeWidth={1.85} />
          <span>Sign out</span>
        </button>
      </div>
    </div>
  );
}

export interface SidebarProps {
  groups: NavGroupConfig[];
  activeRoute: AdminRoute;
  onSelectRoute: (route: AdminRoute) => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  pinned: boolean;
  onTogglePinned: () => void;
  header: ReactNode;
  footer: ReactNode;
}

export function Sidebar({
  groups,
  activeRoute,
  onSelectRoute,
  mobileOpen,
  onCloseMobile,
  pinned,
  onTogglePinned,
  header,
  footer,
}: SidebarProps) {
  const [hovered, setHovered] = useState(false);
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>(readExpandedGroups);

  // Auto-expand parent submenu when a child route becomes active
  useEffect(() => {
    for (const group of groups) {
      for (const item of group.items) {
        if (item.children?.some((c) => c.id === activeRoute)) {
          setExpandedGroups((prev) => {
            if (prev[item.id]) return prev;
            const next = { ...prev, [item.id]: true };
            saveExpandedGroups(next);
            return next;
          });
        }
      }
    }
  }, [activeRoute, groups]);

  const handleToggleGroup = (groupId: string) => {
    setExpandedGroups((prev) => {
      const next = { ...prev, [groupId]: !prev[groupId] };
      saveExpandedGroups(next);
      return next;
    });
  };

  const handleSelectRoute = (route: AdminRoute) => {
    onSelectRoute(route);
    onCloseMobile();
  };

  const isVisuallyCollapsed = !pinned && !hovered && !mobileOpen;

  return (
    <>
      {mobileOpen && <div className="sidebar-backdrop" onClick={onCloseMobile} />}
      <aside
        id="workspace-sidebar"
        className={`sidebar ${mobileOpen ? 'open' : ''} ${!pinned && !mobileOpen ? 'collapsed' : ''} ${!pinned && hovered ? 'hover-open' : ''}`}
        onMouseEnter={() => { if (!pinned) setHovered(true); }}
        onMouseLeave={() => setHovered(false)}
      >
        <SidebarCollapseButton
          pinned={pinned}
          onToggle={() => {
            onTogglePinned();
            if (pinned) setHovered(false);
          }}
        />
        {header}
        <nav className="sidebar-nav" aria-label="Primary navigation">
          {groups.map((group) => (
            <SidebarGroup
              key={group.id}
              group={group}
              activeRoute={activeRoute}
              expandedGroups={expandedGroups}
              collapsed={isVisuallyCollapsed}
              onToggleGroup={handleToggleGroup}
              onSelectRoute={handleSelectRoute}
            />
          ))}
        </nav>
        {footer}
      </aside>
    </>
  );
}
