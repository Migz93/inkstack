import * as Dialog from '@radix-ui/react-dialog';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import {
  ChevronUp, Database, FlaskConical, KeyRound, LayoutDashboard, LogOut, Menu, Monitor, Server, Settings, X,
} from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { Link, NavLink } from 'react-router-dom';
import { api } from '../lib/api';
import { cn } from '../lib/utils';
import { Button } from './ui/button';

interface LayoutProps {
  children: ReactNode;
  user: { username: string };
  version: string;
  onLogout: () => void;
}

const navItems = [
  { path: '/', label: 'Dashboard', icon: LayoutDashboard },
  { path: '/devices', label: 'Devices', icon: Monitor },
  { path: '/sources', label: 'Sources', icon: Database },
  { path: '/settings', label: 'Settings', icon: Settings },
];

const logo = '/favicon.png';
const sidebarAction = 'flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring';

interface SidebarProps {
  username: string;
  version: string;
  signingOut: boolean;
  signOutError: string;
  onNavigate?: () => void;
  onSignOut: () => void;
}

function Sidebar({ username, version, signingOut, signOutError, onNavigate, onSignOut }: SidebarProps) {
  const BuildIcon = import.meta.env.DEV ? FlaskConical : Server;

  return (
    <>
      <div className="flex items-center gap-3 border-b px-6 py-5">
        <Link to="/" onClick={onNavigate} className="flex min-w-0 flex-1 items-center gap-3">
          <img src={logo} alt="" width="32" height="32" className="size-8 shrink-0 rounded-lg" />
          <div>
            <div className="font-headline text-sm font-bold leading-tight">Inkstack</div>
            <div className="text-xs leading-tight text-muted-foreground">E-ink Display Studio</div>
          </div>
        </Link>
        {onNavigate && (
          <Dialog.Close asChild>
            <Button variant="ghost" size="icon" className="-mr-3 size-8" aria-label="Close navigation">
              <X size={18} />
            </Button>
          </Dialog.Close>
        )}
      </div>

      <nav aria-label="Main navigation" className="min-h-0 flex-1 space-y-0.5 overflow-y-auto px-3 py-4">
        {navItems.map(({ path, label, icon: Icon }) => (
          <NavLink
            key={path}
            to={path}
            end={path === '/'}
            onClick={onNavigate}
            className={({ isActive }) => cn(
              sidebarAction,
              isActive && 'bg-accent font-semibold text-accent-foreground hover:bg-accent hover:text-accent-foreground'
            )}
          >
            <Icon size={18} strokeWidth={1.75} aria-hidden="true" />
            {label}
          </NavLink>
        ))}
      </nav>

      <div className="border-t px-3 pb-2 pt-3">
        <DropdownMenu.Root modal={false}>
          <DropdownMenu.Trigger asChild>
            <button type="button" className={cn(sidebarAction, 'gap-3 py-2 text-foreground data-[state=open]:bg-muted')}>
              <span className="grid size-8 shrink-0 place-items-center rounded-full bg-secondary text-xs font-semibold text-secondary-foreground" aria-hidden="true">
                {username.charAt(0).toUpperCase()}
              </span>
              <span className="min-w-0 flex-1 truncate text-left">{username}</span>
              <ChevronUp size={16} className="shrink-0 text-muted-foreground" aria-hidden="true" />
            </button>
          </DropdownMenu.Trigger>

          <DropdownMenu.Content side="top" align="start" sideOffset={8} className="z-50 w-(--radix-dropdown-menu-trigger-width) rounded-xl border bg-popover p-1 text-popover-foreground shadow-lg">
            <DropdownMenu.Label className="truncate border-b px-3 py-2 text-sm font-semibold">
              {username}
            </DropdownMenu.Label>
            <DropdownMenu.Item asChild className="flex cursor-pointer items-center gap-3 rounded-lg px-3 py-2.5 text-sm text-muted-foreground outline-none data-highlighted:bg-muted data-highlighted:text-foreground">
              <Link to="/account" onClick={onNavigate}>
                <KeyRound size={16} strokeWidth={1.75} aria-hidden="true" />
                Change Password
              </Link>
            </DropdownMenu.Item>
            <DropdownMenu.Item
              onSelect={onSignOut}
              disabled={signingOut}
              className="flex cursor-pointer items-center gap-3 rounded-lg px-3 py-2.5 text-sm text-muted-foreground outline-none data-disabled:opacity-50 data-highlighted:bg-muted data-highlighted:text-foreground"
            >
              <LogOut size={16} strokeWidth={1.75} aria-hidden="true" />
              {signingOut ? 'Signing out…' : 'Sign out'}
            </DropdownMenu.Item>
          </DropdownMenu.Content>
        </DropdownMenu.Root>
        {signOutError && <p role="alert" className="px-3 pt-2 text-xs text-destructive">{signOutError}</p>}
      </div>

      <div className="px-3 pb-3">
        <Link to="/settings?tab=about" onClick={onNavigate} className={sidebarAction}>
          <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-secondary">
            <BuildIcon size={16} strokeWidth={1.75} aria-hidden="true" />
          </span>
          <span className="text-xs leading-tight">
            <span className="block font-semibold text-foreground">{import.meta.env.DEV ? 'Inkstack Development' : 'Inkstack'}</span>
            <span className="mt-0.5 block font-mono text-muted-foreground">{version}</span>
          </span>
        </Link>
      </div>
    </>
  );
}

export function Layout({ children, user, version, onLogout }: LayoutProps) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState('');

  useEffect(() => {
    const desktop = window.matchMedia('(min-width: 48rem)');
    function closeDrawer(event: MediaQueryListEvent) {
      if (event.matches) setMobileOpen(false);
    }

    desktop.addEventListener('change', closeDrawer);
    return () => desktop.removeEventListener('change', closeDrawer);
  }, []);

  async function handleLogout() {
    setSigningOut(true);
    setSignOutError('');
    try {
      await api.logout();
      setMobileOpen(false);
      onLogout();
    } catch {
      setSignOutError('Could not sign out. Try again.');
    } finally {
      setSigningOut(false);
    }
  }

  const sidebar = { username: user.username, version, signingOut, signOutError, onSignOut: handleLogout };

  return (
    <div className="min-h-screen">
      <aside className="fixed inset-y-0 left-0 hidden w-64 flex-col border-r bg-sidebar md:flex">
        <Sidebar {...sidebar} />
      </aside>

      <div className="min-w-0 md:pl-64">
        <Dialog.Root open={mobileOpen} onOpenChange={setMobileOpen}>
          <header className="sticky top-0 z-20 flex items-center gap-3 border-b bg-sidebar px-4 py-3 md:hidden">
            <Dialog.Trigger asChild>
              <Button variant="ghost" size="icon" className="size-8" aria-label="Open navigation">
                <Menu size={20} aria-hidden="true" />
              </Button>
            </Dialog.Trigger>
            <Link to="/" className="flex items-center gap-3 font-headline text-sm font-bold">
              <img src={logo} alt="" width="24" height="24" className="size-6 rounded-md" />
              Inkstack
            </Link>
          </header>
          <Dialog.Portal>
            <Dialog.Overlay className="fixed inset-0 z-30 bg-slate-950/40" />
            <Dialog.Content
              aria-describedby={undefined}
              className="fixed inset-y-0 left-0 z-40 flex w-64 max-w-full flex-col border-r bg-sidebar shadow-xl motion-safe:data-[state=open]:animate-in motion-safe:data-[state=open]:slide-in-from-left"
            >
              <Dialog.Title className="sr-only">Navigation</Dialog.Title>
              <Sidebar {...sidebar} onNavigate={() => setMobileOpen(false)} />
            </Dialog.Content>
          </Dialog.Portal>
        </Dialog.Root>

        <main className="mx-auto min-w-0 max-w-7xl p-4 sm:p-6">
          {children}
        </main>
      </div>
    </div>
  );
}
