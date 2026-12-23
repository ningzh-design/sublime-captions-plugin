import React from 'react';

interface DialogProps {
  isOpen: boolean;
  onClose: () => void;
  labelledBy: string;
  describedBy?: string;
  role?: 'dialog' | 'alertdialog';
  dismissOnBackdrop?: boolean;
  /** Classes for the <dialog> element itself: use `backdrop:` utilities for the overlay. */
  backdropClassName?: string;
  /** Classes for the panel. */
  className?: string;
  children: React.ReactNode;
}

/**
 * Modal behaviour only, on a native <dialog>: top layer, focus containment, Escape and focus return.
 * It adds no styling; the overlay and panel classes come from the call site.
 */

export const Dialog: React.FC<DialogProps> = ({
  isOpen,
  onClose,
  labelledBy,
  describedBy,
  role = 'dialog',
  dismissOnBackdrop = false,
  backdropClassName = '',
  className = '',
  children,
}) => {
  const ref = React.useRef<HTMLDialogElement>(null);
  // Content renders from the first open on, so a closed dialog adds no headings to the prerendered page,
  // and stays rendered afterwards so closing keeps the native focus return.
  const [hasOpened, setHasOpened] = React.useState(isOpen);
  if (isOpen && !hasOpened) setHasOpened(true);

  React.useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (isOpen && !dialog.open) {
      dialog.showModal();
      // React's autoFocus runs before the dialog opens and is lost, so the initial target is marked with data-autofocus.
      dialog.querySelector<HTMLElement>('[data-autofocus]')?.focus();
    }
    if (!isOpen && dialog.open) dialog.close();
  }, [isOpen]);

  return (
    // Native <dialog> handles focus and Escape; the click handler only detects backdrop clicks.
    // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
    <dialog
      ref={ref}
      role={role}
      aria-labelledby={labelledBy}
      aria-describedby={describedBy}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault();
          onClose();
        }
      }}
      onClick={(event) => {
        if (dismissOnBackdrop && event.target === event.currentTarget) onClose();
      }}
      className={`m-auto max-h-none max-w-none bg-transparent p-4 ${backdropClassName}`}
    >
      <div className={className}>{hasOpened && children}</div>
    </dialog>
  );
};
