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
  settings: <><circle cx="8" cy="8" r="2" /><path d="M8 1.5v2M8 12.5v2M1.5 8h2M12.5 8h2M3.4 3.4l1.4 1.4M11.2 11.2l1.4 1.4M3.4 12.6l1.4-1.4M11.2 4.8l1.4-1.4" /></>,
  map: <><path d="m2 4 4-1.5 4 1.5 4-1.5v9.5L10 13.5 6 12l-4 1.5z" /><path d="M6 2.5V12M10 4v9.5" /></>,
  bell: <><path d="M4 7a4 4 0 0 1 8 0c0 3 1.5 4.5 1.5 4.5h-11S4 10 4 7z" /><path d="M6.5 13.5a1.5 1.5 0 0 0 3 0" /></>,
};
export function Icon({ name }: { name: keyof typeof paths }) {
  return <svg className="pm-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[name]}</svg>;
}
