import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';

interface ConfirmOptions {
  title: string;
  body?: ReactNode;
  action: string;
  danger?: boolean;
}

interface Ui {
  toast: (message: string, tone?: 'ok' | 'error') => void;
  confirm: (options: ConfirmOptions) => Promise<boolean>;
  loginOpen: boolean;
  setLoginOpen: (open: boolean) => void;
}

const UiContext = createContext<Ui | null>(null);

export function UiProvider({ children }: { children: ReactNode }) {
  const [toastState, setToast] = useState<{ message: string; tone: 'ok' | 'error'; id: number } | null>(null);
  const [dialog, setDialog] = useState<(ConfirmOptions & { resolve: (ok: boolean) => void }) | null>(null);
  const [loginOpen, setLoginOpen] = useState(false);

  const toast = useCallback<Ui['toast']>((message, tone = 'ok') => setToast({ message, tone, id: Date.now() }), []);
  const confirm = useCallback<Ui['confirm']>(
    (options) => new Promise((resolve) => setDialog({ ...options, resolve })),
    [],
  );

  useEffect(() => {
    if (!toastState) return;
    const t = setTimeout(() => setToast(null), toastState.tone === 'error' ? 6000 : 3000);
    return () => clearTimeout(t);
  }, [toastState]);

  const answer = (ok: boolean) => {
    dialog?.resolve(ok);
    setDialog(null);
  };

  const value = useMemo(() => ({ toast, confirm, loginOpen, setLoginOpen }), [toast, confirm, loginOpen]);

  return (
    <UiContext value={value}>
      {children}
      <Modal open={!!dialog} onClose={() => answer(false)} title={dialog?.title ?? ''} narrow>
        {dialog?.body && <div className="modal-text">{dialog.body}</div>}
        <div className="modal-actions">
          <button className="btn btn-line" onClick={() => answer(false)}>
            닫기
          </button>
          <button className={`btn ${dialog?.danger ? 'btn-danger' : 'btn-primary'}`} onClick={() => answer(true)}>
            {dialog?.action}
          </button>
        </div>
      </Modal>
      <div className="toast-area" role="status" aria-live="polite">
        {toastState && (
          <div key={toastState.id} className={`toast ${toastState.tone}`}>
            {toastState.message}
          </div>
        )}
      </div>
    </UiContext>
  );
}

export function useUi(): Ui {
  const ui = useContext(UiContext);
  if (!ui) throw new Error('UiProvider 밖에서 사용했습니다.');
  return ui;
}

export function Modal(props: {
  open: boolean;
  onClose?: () => void;
  title: string;
  narrow?: boolean;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const { open, onClose } = props;
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (open && !el.open) el.showModal();
    if (!open && el.open) el.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      className={`modal ${props.narrow ? 'narrow' : ''}`}
      aria-label={props.title}
      onCancel={(e) => {
        e.preventDefault();
        onClose?.();
      }}
      onClick={(e) => {
        if (e.target === ref.current) onClose?.();
      }}
    >
      {open && (
        <div className="modal-box">
          <header className="modal-head">
            <h2>{props.title}</h2>
            {onClose && (
              <button className="icon-btn" onClick={onClose} aria-label="닫기">
                ✕
              </button>
            )}
          </header>
          {props.children}
        </div>
      )}
    </dialog>
  );
}
