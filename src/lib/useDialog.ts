"use client";

import { useEffect, useId, useRef, type RefObject } from "react";

type CloseHandler = () => void;
const openDialogs = new Map<string, CloseHandler>();

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(",");

function getFocusable(container: HTMLElement | null): HTMLElement[] {
  if (!container) return [];
  const nodes = Array.from(
    container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)
  );
  return nodes.filter(
    (el) =>
      !el.hasAttribute("disabled") &&
      el.getAttribute("aria-hidden") !== "true" &&
      (el.offsetWidth > 0 || el.offsetHeight > 0 || el.getClientRects().length > 0)
  );
}

export function useDialog({
  open,
  onClose,
  containerRef,
}: {
  open: boolean;
  onClose: () => void;
  containerRef: RefObject<HTMLElement | null>;
}) {
  const id = useId();
  const onCloseRef = useRef(onClose);
  const triggerRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!open) return;

    // Close any other open dialog so only one is open at a time.
    for (const [otherId, closeOther] of Array.from(openDialogs.entries())) {
      if (otherId !== id) {
        openDialogs.delete(otherId);
        closeOther();
      }
    }
    openDialogs.set(id, () => onCloseRef.current());

    // Capture trigger element to restore focus when closed.
    const active = document.activeElement;
    triggerRef.current = active instanceof HTMLElement ? active : null;

    // Focus first focusable element inside the dialog on next frame.
    const raf = window.requestAnimationFrame(() => {
      const focusables = getFocusable(containerRef.current);
      if (focusables.length > 0) {
        focusables[0].focus();
      } else if (containerRef.current) {
        containerRef.current.focus();
      }
    });

    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onCloseRef.current();
        return;
      }
      if (e.key === "Tab") {
        const focusables = getFocusable(containerRef.current);
        if (focusables.length === 0) {
          e.preventDefault();
          return;
        }
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const current = document.activeElement;
        if (e.shiftKey) {
          if (current === first || !containerRef.current?.contains(current)) {
            e.preventDefault();
            last.focus();
          }
        } else {
          if (current === last || !containerRef.current?.contains(current)) {
            e.preventDefault();
            first.focus();
          }
        }
      }
    };

    window.addEventListener("keydown", onKeyDown, true);

    return () => {
      window.cancelAnimationFrame(raf);
      window.removeEventListener("keydown", onKeyDown, true);
      document.body.style.overflow = prevOverflow;
      openDialogs.delete(id);
      const trigger = triggerRef.current;
      triggerRef.current = null;
      if (trigger && trigger.isConnected) {
        window.requestAnimationFrame(() => trigger.focus());
      }
    };
  }, [open, id, containerRef]);
}
