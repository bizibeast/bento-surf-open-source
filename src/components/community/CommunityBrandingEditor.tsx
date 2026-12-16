import { useEffect, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Check, LoaderCircle } from "lucide-react";
import { toast } from "sonner";
import { getCommunityBranding, type CommunityBrandingProduct } from "@/lib/community-branding";
import { saveCommunityBranding } from "@/lib/community.functions";
import { CommunityBrandingFields } from "./CommunityBrandingFields";
import { CommunityIdentity } from "./CommunityIdentity";

type EditorProps = {
  product: CommunityBrandingProduct & { id: string; title: string; updated_at?: string };
  locked: boolean;
  field?: "avatar" | "cover";
  onSaved: () => void | Promise<void>;
};

export function CommunityBrandingEditor(props: EditorProps) {
  // Switching communities starts a new draft; unrelated saves keep this editor mounted.
  return <CommunityBrandingForm key={props.product.id} {...props} />;
}

function CommunityBrandingForm({ product, locked, onSaved, field }: EditorProps) {
  const { avatarUrl: serverAvatarUrl, coverUrl: serverCoverUrl } = getCommunityBranding(product);
  const [draft, setDraft] = useState(() => {
    const images = getCommunityBranding(product);
    return { images, baseline: images, expectedUpdatedAt: product.updated_at };
  });
  const branding = draft.images;
  const [uploading, setUploading] = useState(false);
  useEffect(() => {
    setDraft((current) => {
      const dirty =
        current.images.avatarUrl !== current.baseline.avatarUrl ||
        current.images.coverUrl !== current.baseline.coverUrl;
      const sameServerImages =
        current.baseline.avatarUrl === serverAvatarUrl &&
        current.baseline.coverUrl === serverCoverUrl;
      if (dirty || uploading) {
        // A private-experience save can advance the row version without changing branding.
        // Changed server images retain the original version so the API rejects a stale save.
        return sameServerImages && current.expectedUpdatedAt !== product.updated_at
          ? { ...current, expectedUpdatedAt: product.updated_at }
          : current;
      }
      if (sameServerImages && current.expectedUpdatedAt === product.updated_at) return current;
      const images = { avatarUrl: serverAvatarUrl, coverUrl: serverCoverUrl };
      return { images, baseline: images, expectedUpdatedAt: product.updated_at };
    });
  }, [serverAvatarUrl, serverCoverUrl, product.updated_at, uploading]);
  const queryClient = useQueryClient();
  const save = useMutation({
    mutationFn: () =>
      saveCommunityBranding({
        data: {
          productId: product.id,
          communityAvatarUrl: branding.avatarUrl,
          coverUrl: branding.coverUrl,
          expectedUpdatedAt: draft.expectedUpdatedAt,
        },
      }),
    onSuccess: async (updated) => {
      const images = getCommunityBranding(updated);
      setDraft({ images, baseline: images, expectedUpdatedAt: updated.updated_at });
      await queryClient.invalidateQueries({ queryKey: ["my-commerce"] });
      await onSaved();
      toast.success("Community appearance saved");
    },
    onError: (error) =>
      toast.error(error instanceof Error ? error.message : "Appearance could not be saved"),
  });
  const disabled = locked || save.isPending;
  return (
    <div className="space-y-5">
      <div>
        <h3 className="font-display text-2xl">Community appearance</h3>
        <p className="mt-2 text-sm leading-6 text-muted-foreground">
          Your profile picture and cover appear on your public offer and inside the member space.
        </p>
      </div>
      <CommunityBrandingFields
        field={field}
        avatarUrl={branding.avatarUrl}
        coverUrl={branding.coverUrl}
        onAvatarChange={(avatarUrl) =>
          setDraft((value) => ({ ...value, images: { ...value.images, avatarUrl } }))
        }
        onCoverChange={(coverUrl) =>
          setDraft((value) => ({ ...value, images: { ...value.images, coverUrl } }))
        }
        disabled={disabled}
        onUploadStateChange={setUploading}
      />
      <CommunityIdentity
        product={{
          ...product,
          cover_url: branding.coverUrl,
          settings: { communityAvatarUrl: branding.avatarUrl },
        }}
        subtitle="Appearance preview"
      />
      <button
        type="button"
        onClick={() => {
          if (!disabled && !uploading) save.mutate();
        }}
        disabled={disabled || uploading}
        className="inline-flex items-center justify-center gap-2 rounded-2xl bg-foreground px-5 py-3 text-sm font-semibold text-background disabled:opacity-50"
      >
        {save.isPending ? (
          <LoaderCircle className="size-4 animate-spin" />
        ) : (
          <Check className="size-4" />
        )}{" "}
        Save appearance
      </button>
    </div>
  );
}
