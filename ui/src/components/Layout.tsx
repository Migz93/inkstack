import * as Dialog from '@radix-ui/react-dialog';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import {
  ChevronUp, Database, FlaskConical, KeyRound, LogOut, Menu, Monitor, Server, Settings, Sparkles, X,
} from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { Link, NavLink } from 'react-router-dom';
import { api } from '../lib/api';
import { cn } from '../lib/utils';
import { ChangePasswordForm } from './ChangePasswordForm';
import { FormDialog } from './FormDialog';
import { Button } from './ui/button';

interface LayoutProps {
  children: ReactNode;
  user: { username: string };
  version: string;
  onLogout: () => void;
}

const navItems = [
  { path: '/devices', label: 'Devices', icon: Monitor },
  { path: '/sources', label: 'Sources', icon: Database },
  { path: '/ai-generation', label: 'AI Generation', icon: Sparkles },
  { path: '/settings', label: 'Settings', icon: Settings },
];

const desktopLayout = '(min-width: 64rem)';
const logo = '/favicon.png';
const sidebarAction = 'flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium text-muted-foreground touch-ui:min-h-11 transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring';

interface SidebarProps {
  username: string;
  version: string;
  signingOut: boolean;
  signOutError: string;
  onNavigate?: () => void;
  onSignOut: () => void;
  onChangePassword: () => void;
  accountButton?: RefObject<HTMLButtonElement | null>;
}

function Sidebar({ username, version, signingOut, signOutError, onNavigate, onSignOut, onChangePassword, accountButton }: SidebarProps) {
  const BuildIcon = import.meta.env.DEV ? FlaskConical : Server;
  const passwordAfterMenu = useRef(false);

  return (
    <>
      <div className="flex items-center gap-3 border-b px-6 py-5 short:py-2.5">
        <Link to="/devices" onClick={onNavigate} className="flex min-w-0 flex-1 items-center gap-3">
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

      <nav aria-label="Main navigation" className="min-h-0 flex-1 space-y-0.5 overflow-y-auto px-3 py-4 short:py-1">
        {navItems.map(({ path, label, icon: Icon }) => (
          <NavLink
            key={path}
            to={path}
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

      <div className="shrink-0 border-t px-3 pb-2 pt-3 short:pb-1 short:pt-1">
        <DropdownMenu.Root modal={false}>
          <DropdownMenu.Trigger asChild>
            <button ref={accountButton} type="button" className={cn(sidebarAction, 'gap-3 py-2 text-foreground data-[state=open]:bg-muted')}>
              <span className="grid size-8 shrink-0 place-items-center rounded-full bg-secondary text-xs font-semibold text-secondary-foreground" aria-hidden="true">
                {username.charAt(0).toUpperCase()}
              </span>
              <span className="min-w-0 flex-1 truncate text-left">{username}</span>
              <ChevronUp size={16} className="shrink-0 text-muted-foreground" aria-hidden="true" />
            </button>
          </DropdownMenu.Trigger>

          <DropdownMenu.Content side="top" align="start" sideOffset={8} collisionPadding={8}
            onCloseAutoFocus={event => {
              if (!passwordAfterMenu.current) return;
              event.preventDefault();
              passwordAfterMenu.current = false;
              onChangePassword();
            }}
            className="z-50 max-h-(--radix-dropdown-menu-content-available-height) w-(--radix-dropdown-menu-trigger-width) overflow-y-auto overscroll-contain rounded-xl border bg-popover p-1 text-popover-foreground shadow-lg">
            <DropdownMenu.Label className="truncate border-b px-3 py-2 text-sm font-semibold">
              {username}
            </DropdownMenu.Label>
            <DropdownMenu.Item onSelect={() => { passwordAfterMenu.current = true; }}
              className="flex cursor-pointer items-center gap-3 rounded-lg px-3 py-2.5 text-sm text-muted-foreground outline-none touch-ui:min-h-11 data-highlighted:bg-muted data-highlighted:text-foreground">
              <KeyRound size={16} strokeWidth={1.75} aria-hidden="true" />
              Change Password
            </DropdownMenu.Item>
            <DropdownMenu.Item
              onSelect={onSignOut}
              disabled={signingOut}
              className="flex cursor-pointer items-center gap-3 rounded-lg px-3 py-2.5 text-sm text-muted-foreground outline-none touch-ui:min-h-11 data-disabled:opacity-50 data-highlighted:bg-muted data-highlighted:text-foreground"
            >
              <LogOut size={16} strokeWidth={1.75} aria-hidden="true" />
              {signingOut ? 'Signing out…' : 'Sign out'}
            </DropdownMenu.Item>
          </DropdownMenu.Content>
        </DropdownMenu.Root>
        {signOutError && <p role="alert" className="px-3 pt-2 text-xs text-destructive">{signOutError}</p>}
      </div>

      <div className="shrink-0 px-3 pb-3 short:pb-1">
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
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [changingPassword, setChangingPassword] = useState(false);
  const passwordInput = useRef<HTMLInputElement>(null);
  const desktopAccount = useRef<HTMLButtonElement>(null);
  const mobileNavigation = useRef<HTMLButtonElement>(null);
  const passwordAfterDrawer = useRef(false);

  useEffect(() => {
    const desktop = window.matchMedia(desktopLayout);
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
      <aside className="fixed inset-y-0 left-0 hidden w-64 flex-col border-r bg-sidebar lg:flex">
        <Sidebar {...sidebar} accountButton={desktopAccount} onChangePassword={() => setPasswordOpen(true)} />
      </aside>

      <div className="min-w-0 lg:pl-64">
        <Dialog.Root open={mobileOpen} onOpenChange={setMobileOpen}>
          <header className="sticky top-0 z-20 flex items-center gap-3 border-b bg-sidebar px-4 py-2 lg:hidden">
            <Dialog.Trigger asChild>
              <Button ref={mobileNavigation} variant="ghost" size="icon" className="size-8" aria-label="Open navigation">
                <Menu size={20} aria-hidden="true" />
              </Button>
            </Dialog.Trigger>
            <Link to="/devices" className="flex items-center gap-3 font-headline text-sm font-bold">
              <img src={logo} alt="" width="24" height="24" className="size-6 rounded-md" />
              Inkstack
            </Link>
          </header>
          <Dialog.Portal>
            <Dialog.Overlay className="fixed inset-0 z-30 bg-slate-950/40" />
            <Dialog.Content
              aria-describedby={undefined}
              onCloseAutoFocus={event => {
                if (!passwordAfterDrawer.current) return;
                event.preventDefault();
                passwordAfterDrawer.current = false;
                setPasswordOpen(true);
              }}
              className="fixed inset-y-0 left-0 z-40 flex w-64 max-w-[calc(100%-1rem)] flex-col border-r bg-sidebar shadow-xl motion-safe:data-[state=open]:animate-in motion-safe:data-[state=open]:slide-in-from-left"
            >
              <Dialog.Title className="sr-only">Navigation</Dialog.Title>
              <Sidebar {...sidebar} onNavigate={() => setMobileOpen(false)} onChangePassword={() => {
                passwordAfterDrawer.current = true;
                setMobileOpen(false);
              }} />
            </Dialog.Content>
          </Dialog.Portal>
        </Dialog.Root>

        <main className="mx-auto min-w-0 max-w-7xl p-4 sm:p-6">
          {children}
        </main>
      </div>
      {passwordOpen && (
        <FormDialog title="Change Password" saving={changingPassword} initialFocus={passwordInput}
          onClose={() => setPasswordOpen(false)}
          restoreFocus={() => {
            const trigger = window.matchMedia(desktopLayout).matches ? desktopAccount : mobileNavigation;
            trigger.current?.focus();
          }}>
          <ChangePasswordForm initialFocus={passwordInput} onSavingChange={setChangingPassword}
            onCancel={() => setPasswordOpen(false)} />
        </FormDialog>
      )}
    </div>
  );
}
