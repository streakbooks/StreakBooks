import { Link } from "@tanstack/react-router";
import { cn } from "@/lib/utils";
import { STREAKBOOKS_BRAND } from "@/lib/brand-identity";

type StreakBooksBrandProps = {
  /** Compact presentation for narrow headers and collapsed navigation. */
  collapsed?: boolean;
  /** Marketing-style tagline (sign-in panel). */
  showTagline?: boolean;
  toHome?: boolean;
  className?: string;
};

/** The shared official wordmark. Every size uses the same source pixels and aspect ratio. */
export function StreakBooksBrand({
  collapsed = false,
  showTagline = false,
  toHome = false,
  className,
}: StreakBooksBrandProps) {
  const plate = (
    <span
      className={cn(
        "inline-flex min-w-0 flex-col items-start rounded-lg bg-white",
        collapsed ? "p-1" : showTagline ? "px-2.5 py-1.5" : "px-1.5 py-1",
        className,
      )}
    >
      <img
        src={STREAKBOOKS_BRAND.logoSrc}
        alt={STREAKBOOKS_BRAND.logoAlt}
        width={STREAKBOOKS_BRAND.logoWidth}
        height={STREAKBOOKS_BRAND.logoHeight}
        className={cn(
          "h-auto max-w-full shrink-0 object-contain",
          collapsed ? "w-12" : showTagline ? "w-40" : "w-36",
        )}
      />
      {showTagline && !collapsed ? (
        <span className="mt-1 w-full text-center text-[0.5rem] font-semibold tracking-[0.2em] text-[#1a7a52]">
          CLOUD ACCOUNTING SOFTWARE
        </span>
      ) : null}
    </span>
  );

  if (toHome) {
    return (
      <Link to="/" aria-label="StreakBooks dashboard" className="inline-flex max-w-full">
        {plate}
      </Link>
    );
  }

  return plate;
}
