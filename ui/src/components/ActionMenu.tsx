import * as Menu from '@radix-ui/react-dropdown-menu';
import { MoreHorizontal } from 'lucide-react';
import { Button } from './ui/button';

export function ActionMenu({ label, actions }: {
  label: string;
  actions: { label: string; run: () => void; disabled?: boolean; destructive?: boolean }[];
}) {
  return (
    <Menu.Root>
      <Menu.Trigger asChild>
        <Button type="button" size="icon" className="size-9" variant="ghost" aria-label={label}>
          <MoreHorizontal size={18} aria-hidden />
        </Button>
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Content align="end" sideOffset={6} className="z-50 min-w-40 rounded-lg border bg-popover p-1 shadow-md">
          {actions.map(action => (
            <Menu.Item key={action.label} onSelect={action.run} disabled={action.disabled}
              className={'cursor-pointer rounded-md px-3 py-2 text-sm outline-none data-highlighted:bg-muted data-disabled:opacity-50 ' +
                (action.destructive ? 'text-destructive' : '')}>
              {action.label}
            </Menu.Item>
          ))}
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  );
}
