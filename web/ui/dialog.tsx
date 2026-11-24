import * as Dialog from "@radix-ui/react-dialog";
import type { ReactNode } from "react";
import { Icon } from "./form.js";

// Design-system Dialog on Radix primitives (focus trap, Esc, aria-labelledby).
export function Modal({ title, open, close, restoreFocus, wide, children }: {
  title: string; open: boolean; close: () => void; restoreFocus: () => void; wide?: boolean | "x"; children: ReactNode;
}) {
  return <Dialog.Root open={open} onOpenChange={next => { if (!next) close(); }}>
    <Dialog.Portal>
      <Dialog.Overlay className="pm-scrim" />
      <Dialog.Content data-slot="dialog-content" aria-describedby={undefined}
        className={wide === "x" ? "xwide" : wide ? "wide" : ""}
        onOpenAutoFocus={event => {
          event.preventDefault();
          (event.target as HTMLElement).focus();
        }}
        onCloseAutoFocus={event => { event.preventDefault(); restoreFocus(); }}>
        <header className="pm-dialog__head">
          <Dialog.Title className="pm-dialog__title">{title}</Dialog.Title>
          <Dialog.Close aria-label="Fechar" className="pm-btn pm-btn--ghost pm-btn--icon"><Icon name="close" /></Dialog.Close>
        </header>
        <div className="pm-dialog__body">{children}</div>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}
