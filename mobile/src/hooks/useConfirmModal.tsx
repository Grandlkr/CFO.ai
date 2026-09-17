import React, { useCallback, useRef, useState } from 'react';
import { ConfirmModal } from '../components/ConfirmModal';

interface ConfirmOptions {
  title: string;
  message: string;
  confirmLabel: string;
  cancelLabel?: string;
  danger?: boolean;
  hideCancel?: boolean;
}

interface AlertOptions {
  title: string;
  message: string;
  okLabel?: string;
}

// Promise-based confirm() so the transaction entry form's multi-step
// "never decide silently" flow (new item? near-duplicate? overselling?)
// reads as plain linear async/await code instead of nested modal callbacks.
export function useConfirmModal() {
  const [options, setOptions] = useState<ConfirmOptions | null>(null);
  const resolver = useRef<((value: boolean) => void) | null>(null);

  const confirm = useCallback((opts: ConfirmOptions): Promise<boolean> => {
    setOptions(opts);
    return new Promise<boolean>((resolve) => {
      resolver.current = resolve;
    });
  }, []);

  // A single-button variant for a hard block with no real decision to make
  // (e.g. "not enough stock") -- just an acknowledgment, not a choice.
  const alert = useCallback((opts: AlertOptions): Promise<void> => {
    setOptions({ title: opts.title, message: opts.message, confirmLabel: opts.okLabel ?? 'OK', hideCancel: true });
    return new Promise<void>((resolve) => {
      resolver.current = () => resolve();
    });
  }, []);

  const handle = useCallback((value: boolean) => {
    setOptions(null);
    resolver.current?.(value);
    resolver.current = null;
  }, []);

  const ConfirmComponent = (
    <ConfirmModal
      visible={options !== null}
      title={options?.title ?? ''}
      message={options?.message ?? ''}
      confirmLabel={options?.confirmLabel ?? 'Confirm'}
      cancelLabel={options?.cancelLabel}
      danger={options?.danger}
      hideCancel={options?.hideCancel}
      onConfirm={() => handle(true)}
      onCancel={() => handle(false)}
    />
  );

  return { confirm, alert, ConfirmComponent };
}
