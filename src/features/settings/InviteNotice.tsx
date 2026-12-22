'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Button, Field, Input } from '@/components/ui';
import type { InviteResult } from './inviteMail';

/** After an invitation: whether the letter went out, and the link to pass on by hand. */
export function InviteNotice({ invite, onDone }: { invite: InviteResult; onDone: () => void }) {
  const t = useTranslations();
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(invite.link);
      setCopied(true);
    } catch {
      // No access to the clipboard: the link is in the field, selected on focus.
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <p role="status" className="text-sm">
        {t(invite.sent ? 'settings.users.inviteSent' : 'settings.users.inviteNotSent', { email: invite.email })}
      </p>
      <Field label={t('settings.users.inviteLink')} htmlFor="invite-link">
        <Input id="invite-link" readOnly value={invite.link} onFocus={(e) => e.currentTarget.select()} />
      </Field>
      <p className="text-muted text-xs">{t('settings.users.inviteLinkHint')}</p>
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={copy}>
          {t(copied ? 'settings.users.copied' : 'settings.users.copyLink')}
        </Button>
        <Button onClick={onDone}>{t('common.actions.close')}</Button>
      </div>
    </div>
  );
}
