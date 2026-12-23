import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { avatarDeliveryUrl } from "@/lib/media-variants";
import { micro } from "@/lib/micro-app-ui";
import { updateProfile } from "@/lib/profile.functions";
import { uploadFile } from "@/lib/upload";

type Profile = {
  username: string;
  display_name: string | null;
  avatar_url: string | null;
};

export function AccountProfileEditor({ profile }: { profile: Profile }) {
  const queryClient = useQueryClient();
  const fileInput = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState<string | null>(null);
  const name = draft ?? profile.display_name ?? "";
  const photo = avatarDeliveryUrl(profile.avatar_url);
  const save = useMutation({
    mutationFn: async (value: string | File) => {
      const data =
        typeof value === "string"
          ? { display_name: value }
          : { avatar_url: await uploadFile(value, "avatar") };
      return updateProfile({ data });
    },
    onSuccess: async (_, value) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["my-profile"] }),
        queryClient.invalidateQueries({ queryKey: ["workspace-session"] }),
      ]);
      if (typeof value === "string") setDraft(null);
      toast.success(typeof value === "string" ? "Display name saved" : "Profile photo updated");
    },
    onError: (error) => toast.error(error.message || "Could not update profile"),
  });
  const canSave = !save.isPending && name.trim() && name.trim() !== profile.display_name;

  return (
    <div className="mt-4 flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex items-center gap-4">
        {photo ? (
          <img src={photo} alt="Profile photo" className="size-16 rounded-full object-cover" />
        ) : (
          <span
            aria-hidden="true"
            className="grid size-16 place-items-center rounded-full bg-[#f2f5fb] text-xl font-semibold"
          >
            {(profile.display_name || profile.username).charAt(0).toUpperCase()}
          </span>
        )}
        <input
          ref={fileInput}
          type="file"
          accept="image/*"
          aria-label="Profile photo"
          hidden
          disabled={save.isPending}
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (!file) return;
            if (!file.type.startsWith("image/")) {
              toast.error("Choose an image file.");
              return;
            }
            save.mutate(file);
          }}
        />
        <button
          type="button"
          className={micro.btnOutline}
          disabled={save.isPending}
          onClick={() => fileInput.current?.click()}
        >
          {save.isPending && typeof save.variables !== "string"
            ? "Uploading…"
            : photo
              ? "Change photo"
              : "Add photo"}
        </button>
      </div>
      <form
        className="min-w-0 sm:w-80"
        onSubmit={(event) => {
          event.preventDefault();
          if (canSave) save.mutate(name.trim());
        }}
      >
        <label
          className="block text-xs font-semibold text-[#17213a]/55"
          htmlFor="account-display-name"
        >
          Display name
        </label>
        <div className="mt-2 flex items-center gap-2 rounded-lg bg-[#f2f5fb] p-1.5 pl-4 focus-within:ring-2 focus-within:ring-[#3478f6]/45">
          <input
            id="account-display-name"
            className="min-w-0 flex-1 bg-transparent text-sm font-medium outline-none"
            placeholder={profile.username}
            value={name}
            maxLength={60}
            disabled={save.isPending}
            onChange={(event) => setDraft(event.target.value)}
          />
          <button
            type="submit"
            disabled={!canSave}
            className={`${micro.btnPrimaryCompact} disabled:opacity-30`}
          >
            {save.isPending && typeof save.variables === "string" ? "Saving…" : "Save"}
          </button>
        </div>
      </form>
    </div>
  );
}
