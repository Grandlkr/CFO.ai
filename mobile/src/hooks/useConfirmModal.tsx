import React, { useCallback, useRef, useState } from 'react';
import { ConfirmModal } from '../components/ConfirmModal';

interface ConfirmOptions {
  title: string;
  message: string;
  confirmLabel: string;
  cancelLabel?: string;
  danger?: boolean;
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
      onConfirm={() => handle(true)}
      onCancel={() => handle(false)}
    />
  );

  return { confirm, ConfirmComponent };
}
