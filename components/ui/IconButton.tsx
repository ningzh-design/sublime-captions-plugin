import React from 'react';

interface IconButtonProps extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'aria-label'> {
  label: string;
}

/**
 * An icon-only button: supplies the accessible name, tooltip and `type="button"`. It adds no styling;
 * every visual class comes from the call site.
 */
export const IconButton = React.forwardRef<HTMLButtonElement, IconButtonProps>(
  ({ label, title, type = 'button', children, ...props }, ref) => (
    <button {...props} ref={ref} type={type} aria-label={label} title={title ?? label}>
      {children}
    </button>
  ),
);

IconButton.displayName = 'IconButton';
