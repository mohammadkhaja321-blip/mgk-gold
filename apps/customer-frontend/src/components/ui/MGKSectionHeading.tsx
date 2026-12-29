import { cn } from "@/lib/utils";
import { Sparkles } from "lucide-react";

interface MGKSectionHeadingProps {
  title: string;
  subtitle?: string;
  align?: "left" | "center";
  className?: string;
  showDivider?: boolean;
}

export default function MGKSectionHeading({
  title,
  subtitle,
  align = "center",
  className,
  showDivider = true,
}: MGKSectionHeadingProps) {
  return (
    <div
      className={cn(
        "mb-10",
        align === "center" && "text-center",
        className
      )}
    >
      {showDivider && align === "center" && (
        <div className="mgk-divider max-w-xs mx-auto mb-4">
          <Sparkles className="mgk-divider-icon w-4 h-4" />
        </div>
      )}
      <h2
        className={cn(
          "mgk-section-heading",
          align === "center" ? "text-3xl md:text-4xl" : "text-2xl md:text-3xl"
        )}
        style={{ fontFamily: "var(--font-display)" }}
      >
        {title}
      </h2>
      {subtitle && (
        <p className={cn(
          "mgk-section-subtitle text-base md:text-lg",
          align === "center" && "max-w-lg mx-auto"
        )}>
          {subtitle}
        </p>
      )}
    </div>
  );
}
