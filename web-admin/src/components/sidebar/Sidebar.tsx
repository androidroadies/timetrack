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
      title={pinned ? 'Collapse sidebar' : 'Expand sidebar'}
      aria-label={pinned ? 'Collapse sidebar' : 'Expand sidebar'}
      aria-pressed={!pinned}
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
      <div className="sidebar-brand-text">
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
      <Icon size={15} strokeWidth={1.85} aria-hidden="true" />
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
  const [hoverOpen, setHoverOpen] = useState(false);
  const [pinnedOpen, setPinnedOpen] = useState(false);
  const popoverOpen = collapsed && (hoverOpen || pinnedOpen);
  const [popoverTop, setPopoverTop] = useState<number>(120);
  const containerRef = useRef<HTMLDivElement>(null);

  const updatePopoverPosition = () => {
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect) return;
    const estimatedHeight = Math.min(360, children.length * 36 + 44);
    const maxTop = Math.max(12, window.innerHeight - estimatedHeight - 12);
    setPopoverTop(Math.max(12, Math.min(rect.top, maxTop)));
  };

  useEffect(() => {
    if (!collapsed) {
      setHoverOpen(false);
      setPinnedOpen(false);
    }
  }, [collapsed]);

  useEffect(() => {
    if (!popoverOpen) return;
    updatePopoverPosition();
    function handleOutside(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setHoverOpen(false);
        setPinnedOpen(false);
      }
    }
    function handleKey(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        setHoverOpen(false);
        setPinnedOpen(false);
      }
    }
    document.addEventListener('mousedown', handleOutside);
    window.addEventListener('keydown', handleKey);
    window.addEventListener('resize', updatePopoverPosition);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('keydown', handleKey);
      window.removeEventListener('resize', updatePopoverPosition);
    };
  }, [popoverOpen]);

  return (
    <div
      ref={containerRef}
      className="sidebar-submenu-wrapper"
      data-submenu={item.id}
      onMouseEnter={() => {
        if (collapsed) {
          updatePopoverPosition();
          setHoverOpen(true);
        }
      }}
      onMouseLeave={() => { if (collapsed) setHoverOpen(false); }}
    >
      <button
        type="button"
        className={`nav-item nav-item-parent ${hasActiveChild ? 'has-active-child' : ''}`}
        aria-expanded={collapsed ? popoverOpen : expanded}
        aria-haspopup={collapsed ? 'menu' : undefined}
        title={item.label}
        onClick={() => {
          if (collapsed) {
            updatePopoverPosition();
            if (pinnedOpen) {
              setPinnedOpen(false);
              setHoverOpen(false);
            } else {
              setPinnedOpen(true);
            }
          } else {
            onToggle();
          }
        }}
      >
        <span className="nav-item-main">
          <Icon size={17} strokeWidth={1.85} aria-hidden="true" />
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

      {popoverOpen && (
        <div
          className="sidebar-popover"
          role="menu"
          aria-label={item.label}
          style={{ top: popoverTop }}
        >
          <div className="sidebar-popover-title">{item.label}</div>
          {children.map((child) => {
            const ChildIcon = child.icon;
            const active = activeRoute === child.id;
            return (
              <button
                key={child.id}
                type="button"
                role="menuitem"
                aria-current={active ? 'page' : undefined}
                title={child.label}
                className={`sidebar-popover-item ${active ? 'active' : ''}`}
                onClick={() => {
                  onSelect(child.id);
                  setHoverOpen(false);
                  setPinnedOpen(false);
                }}
              >
                <ChildIcon size={14} strokeWidth={1.85} aria-hidden="true" />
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
  collapsed,
  onSelect,
  onTooltip,
}: {
  item: NavItemConfig;
  active: boolean;
  collapsed?: boolean;
  onSelect: (route: AdminRoute) => void;
  onTooltip?: (tip: { label: string; top: number } | null) => void;
}) {
  const Icon = item.icon;
  const showTip = (el: HTMLElement) => {
    if (!collapsed || !onTooltip) return;
    const rect = el.getBoundingClientRect();
    onTooltip({ label: item.label, top: rect.top + rect.height / 2 });
  };
  return (
    <button
      type="button"
      className={`nav-item ${active ? 'active' : ''}`}
      aria-current={active ? 'page' : undefined}
      title={item.label}
      onMouseEnter={(e) => showTip(e.currentTarget)}
      onMouseLeave={() => onTooltip?.(null)}
      onFocus={(e) => showTip(e.currentTarget)}
      onBlur={() => onTooltip?.(null)}
      onClick={() => onSelect(item.id)}
    >
      <Icon size={17} strokeWidth={1.85} aria-hidden="true" />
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
  onTooltip,
}: {
  group: NavGroupConfig;
  activeRoute: AdminRoute;
  expandedGroups: Record<string, boolean>;
  collapsed: boolean;
  onToggleGroup: (groupId: string) => void;
  onSelectRoute: (route: AdminRoute) => void;
  onTooltip?: (tip: { label: string; top: number } | null) => void;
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
              collapsed={collapsed}
              onSelect={onSelectRoute}
              onTooltip={onTooltip}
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
        data-tooltip={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
      >
        <span className="theme-switch-label">
          {theme === 'dark' ? <Moon size={15} strokeWidth={1.85} aria-hidden="true" /> : <Sun size={15} strokeWidth={1.85} aria-hidden="true" />}
          <span>{theme === 'dark' ? 'Dark theme' : 'Light theme'}</span>
        </span>
        <span className="muted" style={{ fontSize: 11 }}>Switch</span>
      </button>

      <div className="account-card">
        <div className="account-meta">
          <strong title={userName}>{userName}</strong>
          <small title={userEmail}>{userEmail}</small>
        </div>
        <button
          type="button"
          className="signout-btn"
          onClick={onLogout}
          disabled={busy}
          title="Sign out"
          aria-label="Sign out"
          data-tooltip="Sign out"
        >
          <LogOut size={14} strokeWidth={1.85} aria-hidden="true" />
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
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>(readExpandedGroups);
  const [tooltip, setTooltip] = useState<{ label: string; top: number } | null>(null);
  const navRef = useRef<HTMLElement>(null);
  const toggledGroup = useRef<string | null>(null);

  // Direct links and long menus can leave the current page's item outside the visible part of the menu.
  // A submenu that was just opened can be outside it too, and then matters more than the current page.
  useEffect(() => {
    const nav = navRef.current;
    const item = nav?.querySelector(toggledGroup.current ? `[data-submenu="${toggledGroup.current}"]` : '[aria-current=page]');
    toggledGroup.current = null;
    if (!nav || !item) return;
    // Show the current page together with the rest of its submenu when there is room for all of it
    const submenu = item.closest('[data-submenu]');
    const target = submenu && submenu.clientHeight <= nav.clientHeight ? submenu : item;
    const box = nav.getBoundingClientRect();
    const { top, bottom } = target.getBoundingClientRect();
    if (top < box.top) nav.scrollTop -= box.top - top + 8;
    else if (bottom > box.bottom) nav.scrollTop += bottom - box.bottom + 8;
  }, [activeRoute, expandedGroups, mobileOpen]);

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
    toggledGroup.current = groupId;
    setExpandedGroups((prev) => {
      const next = { ...prev, [groupId]: !prev[groupId] };
      saveExpandedGroups(next);
      return next;
    });
  };

  const handleSelectRoute = (route: AdminRoute) => {
    setTooltip(null);
    onSelectRoute(route);
    onCloseMobile();
  };

  const isVisuallyCollapsed = !pinned && !mobileOpen;

  useEffect(() => {
    if (!isVisuallyCollapsed) setTooltip(null);
  }, [isVisuallyCollapsed]);

  return (
    <>
      {mobileOpen && <div className="sidebar-backdrop" onClick={onCloseMobile} />}
      <aside
        id="workspace-sidebar"
        className={`sidebar ${mobileOpen ? 'open' : ''} ${isVisuallyCollapsed ? 'collapsed' : ''}`.trim()}
      >
        <SidebarCollapseButton
          pinned={pinned}
          onToggle={onTogglePinned}
        />
        {header}
        <nav
          ref={navRef}
          className="sidebar-nav"
          aria-label="Primary navigation"
          onScroll={() => setTooltip(null)}
        >
          {groups.map((group) => (
            <SidebarGroup
              key={group.id}
              group={group}
              activeRoute={activeRoute}
              expandedGroups={expandedGroups}
              collapsed={isVisuallyCollapsed}
              onToggleGroup={handleToggleGroup}
              onSelectRoute={handleSelectRoute}
              onTooltip={setTooltip}
            />
          ))}
        </nav>
        {footer}
      </aside>
      {isVisuallyCollapsed && tooltip && (
        <div
          className="sidebar-tooltip"
          role="tooltip"
          style={{ top: tooltip.top }}
        >
          {tooltip.label}
        </div>
      )}
    </>
  );
}
