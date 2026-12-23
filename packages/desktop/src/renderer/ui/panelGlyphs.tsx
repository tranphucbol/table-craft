import { SidebarSimple, type Icon } from "@phosphor-icons/react";
import { forwardRef } from "react";
import { cn } from "@table-craft/desktop/renderer/ui/cn.js";

/** The side panel glyph turned so its panel sits at the bottom, where a console's results are. */
export const ResultsPanelGlyph: Icon = forwardRef(function ResultsPanelGlyph({ className, ...props }, ref) {
  return <SidebarSimple ref={ref} {...props} className={cn(className, "-rotate-90")} />;
});
