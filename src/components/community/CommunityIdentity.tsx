import { useState, type ReactNode } from "react";
import { Pencil } from "lucide-react";
import { DecodedImage } from "@/components/DecodedImage";
import { getCommunityBranding, type CommunityBrandingProduct } from "@/lib/community-branding";

function IdentityImage({
  src,
  alt,
  className,
  fallback,
}: {
  src: string | null;
  alt: string;
  className: string;
  fallback?: ReactNode;
}) {
  const [failed, setFailed] = useState(false);
  if (!src || failed) return fallback ?? null;
  return (
    <DecodedImage
      src={src}
      alt={alt}
      loading="eager"
      className={className}
      onError={() => setFailed(true)}
    />
  );
}

/** One public identity, used inside each surface's existing access boundary. */
export function CommunityIdentity({
  product,
  heading,
  headingLevel = 2,
  subtitle,
  actions,
  onEditAvatar,
  onEditCover,
  className = "",
}: {
  product: CommunityBrandingProduct & { title: string };
  heading?: ReactNode;
  headingLevel?: 1 | 2;
  subtitle?: ReactNode;
  actions?: ReactNode;
  onEditAvatar?: () => void;
  onEditCover?: () => void;
  className?: string;
}) {
  const { avatarUrl, coverUrl } = getCommunityBranding(product);
  const Heading = headingLevel === 1 ? "h1" : "h2";
  return (
    <section
      className={`min-w-0 overflow-hidden rounded-[28px] border border-border bg-card text-card-foreground ${className}`}
    >
      <div
        className="relative aspect-[3/1] max-h-52 min-h-24 w-full overflow-hidden bg-gradient-to-br from-primary/25 via-muted to-primary/10"
        aria-hidden={(!coverUrl && !onEditCover) || undefined}
      >
        <IdentityImage
          key={coverUrl}
          src={coverUrl}
          alt={`${product.title} cover`}
          className="absolute inset-0 size-full object-cover"
        />
        {onEditCover && (
          <button
            type="button"
            onClick={onEditCover}
            aria-label="Edit community cover"
            title="Edit cover"
            className="absolute right-3 top-3 inline-flex size-9 items-center justify-center rounded-full border border-border bg-card text-foreground shadow-sm hover:bg-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
          >
            <Pencil className="size-4" />
          </button>
        )}
      </div>
      <div className="relative px-5 pb-5 sm:px-7 sm:pb-7">
        <div className="relative -mt-9 mb-4 size-20 shrink-0 sm:-mt-11 sm:size-24">
          <div className="flex size-full items-center justify-center overflow-hidden rounded-[24px] border-4 border-card bg-muted text-3xl font-semibold text-foreground shadow-sm">
            <IdentityImage
              key={avatarUrl}
              src={avatarUrl}
              alt={`${product.title} profile picture`}
              className="size-full object-cover"
              fallback={
                <span aria-label="Community profile picture placeholder">
                  {Array.from(product.title.trim())[0]?.toUpperCase() || "C"}
                </span>
              }
            />
          </div>
          {onEditAvatar && (
            <button
              type="button"
              onClick={onEditAvatar}
              aria-label="Edit community profile picture"
              title="Edit profile picture"
              className="absolute -right-1 -top-1 inline-flex size-8 items-center justify-center rounded-full border border-border bg-card text-foreground shadow-sm hover:bg-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
            >
              <Pencil className="size-3.5" />
            </button>
          )}
        </div>
        <div className="flex min-w-0 flex-col gap-4 sm:flex-row sm:items-end">
          <div className="min-w-0 flex-1">
            <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">
              {product.kind === "membership" ? "Membership" : "Community"}
            </p>
            {heading || (
              <Heading className="font-display text-3xl leading-tight tracking-tight [overflow-wrap:anywhere] sm:text-4xl">
                {product.title}
              </Heading>
            )}
            {subtitle && (
              <div className="mt-2 text-sm leading-6 text-muted-foreground [overflow-wrap:anywhere]">
                {subtitle}
              </div>
            )}
          </div>
          {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
        </div>
      </div>
    </section>
  );
}
