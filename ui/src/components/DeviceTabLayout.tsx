import type { ReactNode, Ref } from 'react';
import { Card } from './ui/card';

export function DeviceTabLayout({ title, titleRef, actions, children }: {
  title: string;
  titleRef?: Ref<HTMLHeadingElement>;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="space-y-4">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h2 ref={titleRef} tabIndex={titleRef ? -1 : undefined} className="text-lg font-semibold">{title}</h2>
        {actions}
      </header>
      <Card className="min-w-0 p-4 sm:p-6">{children}</Card>
    </div>
  );
}
