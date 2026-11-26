import * as Menu from '@radix-ui/react-dropdown-menu';
import { MoreHorizontal } from 'lucide-react';
import { useRef } from 'react';
import { useConfirmation, type Confirmation } from './ConfirmDialog';
import { Button } from './ui/button';

type MenuAction = { label: string; disabled?: boolean } & (
  | { run: () => void; confirmation?: never }
  | { run?: never; confirmation: Confirmation }
);

export function ActionMenu({ label, actions }: { label: string; actions: MenuAction[] }) {
  const menuButton = useRef<HTMLButtonElement>(null);
  const pending = useRef<Confirmation>(undefined);
  const { requestConfirmation, confirmationDialog } = useConfirmation();

  return (
    <>
      <Menu.Root>
        <Menu.Trigger asChild>
          <Button ref={menuButton} type="button" size="icon" className="size-9" variant="ghost" aria-label={label}>
            <MoreHorizontal size={18} aria-hidden />
          </Button>
        </Menu.Trigger>
        <Menu.Portal>
          <Menu.Content align="end" sideOffset={6} className="z-50 min-w-40 rounded-lg border bg-popover p-1 shadow-md"
            onCloseAutoFocus={event => {
              const confirmation = pending.current;
              if (!confirmation) return;
              event.preventDefault();
              pending.current = undefined;
              requestConfirmation({
                ...confirmation,
                restoreFocus: () => {
                  if (menuButton.current?.isConnected) menuButton.current.focus();
                  else confirmation.restoreFocus();
                },
              });
            }}>
            {actions.map(action => (
              <Menu.Item key={action.label} onSelect={() => {
                if (action.confirmation) pending.current = action.confirmation;
                else action.run();
              }} disabled={action.disabled}
                className={'cursor-pointer rounded-md px-3 py-2 text-sm outline-none data-highlighted:bg-muted data-disabled:opacity-50 ' +
                  (action.confirmation?.destructive ? 'text-destructive' : '')}>
                {action.label}
              </Menu.Item>
            ))}
          </Menu.Content>
        </Menu.Portal>
      </Menu.Root>
      {confirmationDialog}
    </>
  );
}
