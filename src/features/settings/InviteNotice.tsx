'use client';

import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui';
import type { InviteResult } from './inviteMail';

/** After an invitation: whether the letter went out. */
export function InviteNotice({ invite, onDone }: { invite: InviteResult; onDone: () => void }) {
  const t = useTranslations();
  return (
    <div className="flex flex-col gap-4">
      <p role="status" className="text-sm">
        {t(invite.sent ? 'settings.users.inviteSent' : 'settings.users.inviteNotSent', { email: invite.email })}
      </p>
      <div className="flex justify-end">
        <Button onClick={onDone}>{t('common.actions.close')}</Button>
      </div>
    </div>
  );
}
