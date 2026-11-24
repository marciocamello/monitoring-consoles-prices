import * as Tabs from "@radix-ui/react-tabs";
import type { ComponentProps } from "react";

// Design-system controls (classes in public/app.css, values in web/tokens.css).
export function Input({ className = "", ...props }: ComponentProps<"input">) {
  return <input data-slot="input" className={"pm-input w-full " + className} {...props} />;
}

type Variant = "primary" | "outline" | "ghost" | "danger";
export function Button({ variant = "primary", size, className = "", ...props }: ComponentProps<"button"> & {
  variant?: Variant; size?: "sm" | "lg" | "icon";
}) {
  const styles = { primary: "pm-btn--primary", outline: "", ghost: "pm-btn--ghost", danger: "pm-btn--danger" }[variant];
  return <button data-slot="button" className={["pm-btn", styles, size && "pm-btn--" + size, className].filter(Boolean).join(" ")} {...props} />;
}

export function Switch({ label, ...props }: Omit<ComponentProps<"input">, "type"> & { label: string }) {
  return <input type="checkbox" role="switch" className="pm-switch" aria-label={label} {...props} />;
}

export const TabsRoot = Tabs.Root;
export const TabsContent = Tabs.Content;
export function TabsList(props: ComponentProps<typeof Tabs.List>) {
  return <Tabs.List className="pm-tabs" {...props} />;
}
export function TabsTrigger(props: ComponentProps<typeof Tabs.Trigger>) {
  return <Tabs.Trigger className="pm-tab" {...props} />;
}

const paths = {
  refresh: <><path d="M13.5 8a5.5 5.5 0 1 1-1.6-3.9" /><path d="M13.5 2.5v3h-3" /></>,
  filter: <path d="M2.5 4h11M4.5 8h7M6.5 12h3" />,
  box: <><path d="M2.5 5 8 2.5 13.5 5v6L8 13.5 2.5 11z" /><path d="M2.5 5 8 7.5 13.5 5M8 7.5v6" /></>,
  down: <><path d="M2.5 4.5 7 9l2.5-2.5 4 4" /><path d="M13.5 7.5v3h-3" /></>,
  pin: <><path d="M8 14s4.5-4.2 4.5-7.5a4.5 4.5 0 0 0-9 0C3.5 9.8 8 14 8 14z" /><circle cx="8" cy="6.5" r="1.5" /></>,
  close: <path d="m4 4 8 8M12 4l-8 8" />,
  settings: <><path d="M2.5 4.5h7M12.5 4.5h1M2.5 11.5h1M6.5 11.5h7" /><circle cx="11" cy="4.5" r="1.5" /><circle cx="5" cy="11.5" r="1.5" /></>,
  map: <><path d="m2 4 4-1.5 4 1.5 4-1.5v9.5L10 13.5 6 12l-4 1.5z" /><path d="M6 2.5V12M10 4v9.5" /></>,
  sun: <><circle cx="8" cy="8" r="3" /><path d="M8 1v1.5M8 13.5V15M1 8h1.5M13.5 8H15M3 3l1 1M12 12l1 1M3 13l1-1M12 4l1-1" /></>,
  moon: <path d="M13 9.5A5.5 5.5 0 0 1 6.5 3a5.5 5.5 0 1 0 6.5 6.5z" />,
  auto: <><circle cx="8" cy="8" r="5.5" /><path d="M8 2.5v11" /><path d="M8 2.5a5.5 5.5 0 0 1 0 11z" fill="currentColor" /></>,
  store: <><path d="M2.5 6.5 3.5 3h9l1 3.5" /><path d="M2.5 6.5a1.8 1.8 0 0 0 3.7 0 1.8 1.8 0 0 0 3.6 0 1.8 1.8 0 0 0 3.7 0" /><path d="M3.5 8.5v5h9v-5M6.5 13.5v-3h3v3" /></>,
  bell: <><path d="M4 7a4 4 0 0 1 8 0c0 3 1.5 4.5 1.5 4.5h-11S4 10 4 7z" /><path d="M6.5 13.5a1.5 1.5 0 0 0 3 0" /></>,
};
export function Icon({ name }: { name: keyof typeof paths }) {
  return <svg className="pm-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[name]}</svg>;
}
