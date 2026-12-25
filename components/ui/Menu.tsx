import React from 'react';
import { getInputModality } from './inputModality';

interface MenuProps extends React.HTMLAttributes<HTMLDivElement> {
  /** Off while the closed menu is still fading out. */
  isOpen?: boolean;
  onClose: () => void;
  triggerRef?: React.RefObject<HTMLElement | null>;
}

/**
 * Menu behaviour only: roving focus, arrow keys, Home/End, Tab and Escape, outside clicks and focus return.
 * It adds no styling; every visual class comes from the call site.
 */

export const Menu: React.FC<MenuProps> = ({
  isOpen = true,
  onClose,
  triggerRef,
  className = '',
  children,
  onClick,
  ...props
}) => {
  const ref = React.useRef<HTMLDivElement>(null);
  const onCloseRef = React.useRef(onClose);
  onCloseRef.current = onClose;

  React.useEffect(() => {
    if (!isOpen) return;
    const items = Array.from(ref.current?.querySelectorAll<HTMLElement>('[role^="menuitem"]:not([disabled])') ?? []);
    items.forEach((item, index) => {
      item.tabIndex = index === 0 ? 0 : -1;
    });
    // Keyboard users land on the first item; after a click the menu itself takes focus so
    // arrow keys and Escape still work without highlighting an item the user did not pick.
    if (getInputModality() === 'keyboard') items[0]?.focus();
    else ref.current?.focus({ preventScroll: true });
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!ref.current?.contains(target) && !triggerRef?.current?.contains(target)) onCloseRef.current();
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [isOpen, triggerRef]);

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const items = Array.from(ref.current?.querySelectorAll<HTMLElement>('[role^="menuitem"]:not([disabled])') ?? []);
    const current = items.indexOf(document.activeElement as HTMLElement);
    let next = current;
    if (event.key === 'ArrowDown') next = (current + 1) % items.length;
    else if (event.key === 'ArrowUp') next = (current - 1 + items.length) % items.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = items.length - 1;
    else if (event.key === 'Tab') {
      event.preventDefault();
      const focusable = Array.from(
        document.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((element) => !ref.current?.contains(element) && element.getClientRects().length > 0);
      const triggerIndex = triggerRef?.current ? focusable.indexOf(triggerRef.current) : -1;
      const target = focusable[triggerIndex + (event.shiftKey ? -1 : 1)];
      onCloseRef.current();
      requestAnimationFrame(() => target?.focus());
      return;
    } else if (event.key === 'Escape') {
      event.preventDefault();
      onCloseRef.current();
      requestAnimationFrame(() => triggerRef?.current?.focus());
      return;
    } else return;
    event.preventDefault();
    items.forEach((item) => {
      item.tabIndex = item === items[next] ? 0 : -1;
    });
    items[next]?.focus();
  };

  return (
    <div
      {...props}
      ref={ref}
      role="menu"
      inert={!isOpen}
      tabIndex={-1}
      onKeyDown={onKeyDown}
      onClick={(event) => {
        onClick?.(event);
        if (event.defaultPrevented || !(event.target as Element).closest('[role^="menuitem"]')) return;
        onCloseRef.current();
        requestAnimationFrame(() => triggerRef?.current?.focus());
      }}
      className={className}
    >
      {children}
    </div>
  );
};
