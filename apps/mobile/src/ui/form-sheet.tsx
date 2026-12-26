import { forwardRef, type ReactNode } from 'react';
import { useI18n } from '@/lib/i18n';
import { Notice } from './bits';
import { Button } from './button';
import { Sheet, type SheetRef } from './sheet';

/** One small form over a screen: its fields, the refusal on top, and Cancel beside the save button. */
export const FormSheet = forwardRef<
  SheetRef,
  {
    title: string;
    action: string;
    danger?: boolean;
    busy: boolean;
    /** Something is still on its way, such as a file being uploaded. */
    wait?: boolean;
    error: string | null;
    onClose: () => void;
    onSave: () => void;
    children: ReactNode;
  }
>(function FormSheet({ title, action, danger, busy, wait, error, onClose, onSave, children }, ref) {
  const i = useI18n();
  return (
    <Sheet
      ref={ref}
      title={title}
      footer={
        <>
          <Button kind="secondary" label={i.t('common.cancel')} onPress={onClose} grow />
          <Button
            kind={danger ? 'danger' : 'primary'}
            label={action}
            onPress={onSave}
            busy={busy}
            disabled={wait}
            grow
            haptic
          />
        </>
      }
    >
      {error ? <Notice tone="error" text={error} /> : null}
      {children}
    </Sheet>
  );
});
