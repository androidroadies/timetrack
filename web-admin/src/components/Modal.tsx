import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { X } from 'lucide-react';

interface ModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  size?: 'sm' | 'md' | 'lg';
  footer?: ReactNode;
  children: ReactNode;
  ariaLabel?: string;
}

const SIZE_CLASS: Record<NonNullable<ModalProps['size']>, string> = {
  sm: 'sa-modal-sm',
  md: '',
  lg: 'timeline-modal',
};

/**
 * Accessible, theme-aware modal dialog with backdrop click and Escape-key dismissal.
 */
export function Modal({
  open,
  onClose,
  title,
  subtitle,
  size = 'md',
  footer,
  children,
  ariaLabel,
}: ModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const pressedBackdrop = useRef(false);
  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!open || !dialog) return;
    const opener = document.activeElement;
    dialog.showModal();
    return () => {
      dialog.close();
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
    };
  }, [open]);

  if (!open) return null;

  return (
    <dialog
      ref={dialogRef}
      className="sa-modal-backdrop shared-modal"
      aria-label={ariaLabel ?? title}
      onCancel={event => {
        // File pickers inside the dialog also send a cancel event.
        if (event.target !== event.currentTarget) return;
        event.preventDefault();
        onClose();
      }}
      // Selecting text in a field and releasing outside the dialog also ends in a click on the backdrop.
      onMouseDown={event => { pressedBackdrop.current = event.target === event.currentTarget; }}
      onClick={event => { if (event.target === event.currentTarget && pressedBackdrop.current) onClose(); }}
    >
      <div
        className={`sa-modal ${SIZE_CLASS[size]}`.trim()}
      >
        <div className="modal-header flex items-start justify-between gap-[12px]">
          <div>
            <h3>{title}</h3>
            {subtitle && <p className="modal-subtitle">{subtitle}</p>}
          </div>
          <button
            type="button"
            className="btn btn-ghost btn-icon btn-sm"
            onClick={onClose}
            aria-label="Close dialog"
          >
            <X size={16} />
          </button>
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="sa-modal-footer">{footer}</div>}
      </div>
    </dialog>
  );
}
