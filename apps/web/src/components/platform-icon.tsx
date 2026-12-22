import { Facebook, Instagram } from "lucide-react";
import { cn } from "@/lib/utils";

export function PlatformIcon({ platform, className, withBg = false }: { platform: string; className?: string; withBg?: boolean }) {
  const isIg = platform === "INSTAGRAM" || platform.startsWith("INSTAGRAM");
  const Icon = isIg ? Instagram : Facebook;
  if (!withBg) return <Icon className={cn("h-4 w-4", isIg ? "text-pink-600" : "text-blue-600", className)} />;
  return (
    <span
      className={cn(
        "inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-white",
        isIg ? "bg-gradient-to-br from-amber-400 via-pink-500 to-purple-600" : "bg-[#1877F2]",
        className,
      )}
    >
      <Icon className="h-3.5 w-3.5" />
    </span>
  );
}
