import { useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Link, Route, Routes } from "react-router";
import { ConfirmDialog, Dialog, Menu } from "../../src/components/layers";
import "../../src/styles/global.css";

// A page only for layers.spec.ts, which builds and serves it itself: the app has no dialog or menu of its own yet.

const LINES = Array.from({ length: 60 }, (_, i) => `Line ${i + 1}`);

function LayersPage() {
    const [dialog, setDialog] = useState(false);
    const [confirm, setConfirm] = useState(false);
    const [presses, setPresses] = useState(0);
    const opener = useRef<HTMLButtonElement>(null);
    const deleter = useRef<HTMLButtonElement>(null);
    return (
        <main style={{ padding: 16 }}>
            <Menu label="Account">
                <Link to="/layers/other">Other page</Link>
                <button type="button" onClick={() => setDialog(true)}>
                    Edit
                </button>
            </Menu>{" "}
            <button type="button" ref={opener} onClick={() => setDialog(true)}>
                Open dialog
            </button>
            <p style={{ marginTop: 160 }}>
                <button type="button" onClick={() => setPresses(presses + 1)}>
                    Pressed {presses} times
                </button>
            </p>
            <div data-testid="table" style={{ overflowX: "auto" }}>
                <div style={{ width: 2000, height: 80 }}>A wide table</div>
            </div>
            {LINES.map((line) => (
                <p key={line}>{line}</p>
            ))}
            <Dialog
                open={dialog}
                onClose={() => setDialog(false)}
                returnFocusRef={opener}
                title={`A-title-without-a-single-space-${"x".repeat(80)}`}
                footer={
                    <button type="button" ref={deleter} onClick={() => setConfirm(true)}>
                        Delete
                    </button>
                }
            >
                <input aria-label="Name" />
                {LINES.map((line) => (
                    <p key={line}>Dialog {line}</p>
                ))}
            </Dialog>
            <ConfirmDialog
                open={confirm}
                title="Delete it?"
                confirmLabel="Delete for good"
                onConfirm={() => setConfirm(false)}
                onCancel={() => setConfirm(false)}
                returnFocusRef={deleter}
            >
                This can't be undone.
            </ConfirmDialog>
        </main>
    );
}

createRoot(document.getElementById("root") as HTMLElement).render(
    <BrowserRouter>
        <LayersPage />
        <Routes>
            <Route path="/layers/other" element={<h1>Other page</h1>} />
            <Route path="*" element={null} />
        </Routes>
    </BrowserRouter>
);
