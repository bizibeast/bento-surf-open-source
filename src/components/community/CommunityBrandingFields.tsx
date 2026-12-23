import { FileDropzone } from "@/components/blocks/FileDropzone";
import { useRef } from "react";

export function CommunityBrandingFields({
  field,
  avatarUrl,
  coverUrl,
  onAvatarChange,
  onCoverChange,
  disabled = false,
  onUploadStateChange,
}: {
  field?: "avatar" | "cover";
  avatarUrl: string | null;
  coverUrl: string | null;
  onAvatarChange: (value: string | null) => void;
  onCoverChange: (value: string | null) => void;
  disabled?: boolean;
  onUploadStateChange?: (uploading: boolean) => void;
}) {
  const uploads = useRef({ avatar: false, cover: false });
  const setUploading = (key: "avatar" | "cover", uploading: boolean) => {
    uploads.current[key] = uploading;
    onUploadStateChange?.(uploads.current.avatar || uploads.current.cover);
  };
  return (
    <div
      className={`grid min-w-0 gap-5 ${!field ? "sm:grid-cols-[140px_minmax(0,1fr)] sm:items-start" : ""}`}
    >
      {field !== "cover" && (
        <FileDropzone
          kind="image"
          label="Community profile picture"
          value={avatarUrl || ""}
          onChange={(value) => onAvatarChange(value || null)}
          aspectRatio="square"
          disabled={disabled}
          onUploadStateChange={(uploading) => setUploading("avatar", uploading)}
          className={field ? "w-36" : "w-36 sm:w-full"}
        />
      )}
      {field !== "avatar" && (
        <FileDropzone
          kind="cover"
          label="Community cover"
          value={coverUrl || ""}
          onChange={(value) => onCoverChange(value || null)}
          aspectRatio="wide"
          disabled={disabled}
          onUploadStateChange={(uploading) => setUploading("cover", uploading)}
        />
      )}
    </div>
  );
}
