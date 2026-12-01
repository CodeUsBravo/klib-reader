import React, { useEffect, useState } from 'react';
import Dialog from '@/components/Dialog';
import { useTranslation } from '@/hooks/useTranslation';
import QuotesView from './QuotesView';

const DIALOG_ID = 'klib_quotes_window';

export const setQuotesDialogVisible = (visible: boolean) => {
  document
    .getElementById(DIALOG_ID)
    ?.dispatchEvent(new CustomEvent('setDialogVisibility', { detail: { visible } }));
};

/** KLib Reader's Quotes window: every quote, note and bookmark, grouped by book. */
export const QuotesDialog: React.FC = () => {
  const _ = useTranslation();
  const [isOpen, setIsOpen] = useState(false);

  useEffect(() => {
    const el = document.getElementById(DIALOG_ID);
    const handle = (event: Event) =>
      setIsOpen((event as CustomEvent<{ visible: boolean }>).detail.visible);
    el?.addEventListener('setDialogVisibility', handle);
    return () => el?.removeEventListener('setDialogVisibility', handle);
  }, []);

  return (
    <Dialog
      id={DIALOG_ID}
      isOpen={isOpen}
      title={_('Quotes')}
      onClose={() => setIsOpen(false)}
      boxClassName='sm:h-[85%]! sm:w-[760px]! sm:max-w-[90vw]!'
      contentClassName='px-4! sm:px-6! flex flex-col min-h-0'
    >
      {isOpen && <QuotesView onOpenBook={() => setIsOpen(false)} />}
    </Dialog>
  );
};

export default QuotesDialog;
