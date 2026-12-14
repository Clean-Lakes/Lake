"use client";

/*
 * AI Chat / Start (Assistant Home) from affectUI Pro.
 * Adapted for the Lake application. See THIRD_PARTY_NOTICES.md.
 */

import { useLayoutEffect, useRef, type FormEvent, type ReactNode } from "react";

export type AssistantHomeStart = {
  title: string;
  actions: readonly {
    label: string;
    icon: ReactNode;
    onSelect: () => void;
    disabled?: boolean;
  }[];
  below?: ReactNode;
};

export function AssistantHomeScreen({ sessionKey, start, children }: {
  sessionKey?: string;
  start?: AssistantHomeStart;
  children: ReactNode;
}) {
  const dock = useRef<HTMLDivElement>(null);
  const origin = useRef<{ sessionKey?: string; top: number } | undefined>(undefined);
  const isStart = !!start;

  function rememberComposer(event: FormEvent<HTMLDivElement>) {
    const form = event.target;
    if (form instanceof HTMLFormElement && form.classList.contains("composer")) {
      origin.current = { sessionKey, top: form.getBoundingClientRect().top };
    }
  }

  // The existing composer stays mounted when Lake receives the first turn.
  useLayoutEffect(() => {
    const from = origin.current;
    if (!from) return;
    if (from.sessionKey !== sessionKey) {
      origin.current = undefined;
      return;
    }
    if (isStart) return;
    origin.current = undefined;
    const composer = dock.current?.querySelector<HTMLFormElement>("form.composer");
    if (!composer?.animate || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const offset = from.top - composer.getBoundingClientRect().top;
    if (Math.abs(offset) < 1) return;
    const animation = composer.animate(
      [{ transform: `translateY(${offset}px)` }, { transform: "none" }],
      { duration: 720, easing: "cubic-bezier(0.22, 1, 0.36, 1)" },
    );
    return () => animation.cancel();
  }, [isStart, sessionKey]);

  return (
    <div ref={dock} className={isStart ? "composer-dock ui-as-start" : "composer-dock"}
      data-phase={isStart ? "start" : undefined}
      onSubmitCapture={isStart ? rememberComposer : undefined}>
      {start && <h1 className="ui-as-start__title">{start.title}</h1>}
      {children}
      {!!start?.actions.length && (
        <div className="ui-as-chips" role="group" aria-label="快捷建议">
          {start.actions.map(action => (
            <button type="button" className="ui-as-chip" key={action.label}
              disabled={action.disabled} onClick={action.onSelect}>
              {action.icon}
              <span>{action.label}</span>
            </button>
          ))}
        </div>
      )}
      {start?.below && <div className="ui-as-start__below">{start.below}</div>}
    </div>
  );
}
