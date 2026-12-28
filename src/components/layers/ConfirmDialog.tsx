import type { ReactNode, RefObject } from "react";
import { Dialog } from "./Dialog";

export interface ConfirmDialogProps {
    open: boolean;
    title: string;
    /** What happens when they confirm, in one or two sentences. */
    children: ReactNode;
    /** The action itself ("Delete memo"), never "OK" or "Yes". */
    confirmLabel: string;
    cancelLabel?: string;
    onConfirm: () => void;
    onCancel: () => void;
    /** The action is running: both buttons wait, and nothing closes the dialog. */
    busy?: boolean;
    /** Why the action failed; the dialog stays open for another try. */
    error?: string | null;
    returnFocusRef?: RefObject<HTMLElement | null>;
}

/** Asks before something that can't be undone. The focus starts on Cancel, so a stray Enter does no harm. */
export function ConfirmDialog({
    open,
    title,
    children,
    confirmLabel,
    cancelLabel = "Cancel",
    onConfirm,
    onCancel,
    busy = false,
    error,
    returnFocusRef,
}: ConfirmDialogProps) {
    return (
        <Dialog
            open={open}
            title={title}
            onClose={() => {
                if (!busy) onCancel();
            }}
            returnFocusRef={returnFocusRef}
            footer={
                <>
                    {/* `aria-disabled`, not `disabled`: a disabled button loses the focus, and with it the dialog. */}
                    <button
                        type="button"
                        // biome-ignore lint/a11y/noAutofocus: a dialog must take the focus
                        autoFocus
                        aria-disabled={busy}
                        onClick={() => {
                            if (!busy) onCancel();
                        }}
                    >
                        {cancelLabel}
                    </button>
                    <button
                        type="button"
                        className="dialog-confirm"
                        aria-disabled={busy}
                        onClick={() => {
                            if (!busy) onConfirm();
                        }}
                    >
                        {confirmLabel}
                    </button>
                </>
            }
        >
            {children}
            {error && (
                <p className="dialog-error" role="alert">
                    {error}
                </p>
            )}
        </Dialog>
    );
}
