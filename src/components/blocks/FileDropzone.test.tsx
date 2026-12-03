import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import { FileDropzone } from "./FileDropzone";
const upload = vi.hoisted(() => vi.fn());
vi.mock("@/lib/upload", () => ({ uploadFile: upload }));
vi.mock("@/lib/profile.functions", () => ({ getMyProfile: async () => ({ plan_id: "store" }) }));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
beforeEach(() => {
  upload.mockReset();
  upload.mockResolvedValue("https://cdn.example.com/new.webp");
});

function show(props: Partial<React.ComponentProps<typeof FileDropzone>> = {}) {
  const change = vi.fn();
  const view = render(
    <QueryClientProvider client={new QueryClient()}>
      <FileDropzone
        kind="image"
        label="Community profile picture"
        aspectRatio="square"
        onChange={change}
        {...props}
      />
    </QueryClientProvider>,
  );
  return { ...view, change };
}

it("provides a square keyboard-operable image control and uploads as ordinary media", async () => {
  const { change } = show();
  const button = screen.getByRole("button", { name: "Upload Community profile picture" });
  expect(button.closest("[data-dropzone]")).toHaveClass("aspect-square");
  const picker = screen.getByLabelText("Community profile picture");
  const click = vi.spyOn(picker, "click");
  button.focus();
  await userEvent.keyboard("{Enter}");
  expect(click).toHaveBeenCalled();
  const file = new File(["test"], "logo.png", { type: "image/png" });
  fireEvent.change(picker, { target: { files: [file] } });
  await waitFor(() => expect(change).toHaveBeenCalledWith("https://cdn.example.com/new.webp"));
  expect(upload).toHaveBeenCalledWith(file, "image");
});

it("allows replacing and removing an image with visible touch controls", () => {
  const { change } = show({ value: "https://cdn.example.com/old.webp" });
  expect(screen.getByRole("button", { name: "Replace Community profile picture" })).toBeEnabled();
  const remove = screen.getByRole("button", { name: "Remove Community profile picture" });
  expect(remove).not.toHaveClass("opacity-0");
  fireEvent.click(remove);
  expect(change).toHaveBeenCalledWith("");
});

it("reports pending uploads so appearance cannot be saved before the new image arrives", async () => {
  let finish!: (url: string) => void;
  upload.mockImplementation(
    () =>
      new Promise<string>((resolve) => {
        finish = resolve;
      }),
  );
  const onUploadStateChange = vi.fn();
  const { change } = show({ onUploadStateChange });
  fireEvent.change(screen.getByLabelText("Community profile picture"), {
    target: { files: [new File(["image"], "logo.png", { type: "image/png" })] },
  });
  expect(onUploadStateChange).toHaveBeenLastCalledWith(true);
  expect(change).not.toHaveBeenCalled();
  finish("https://cdn.example.com/done.webp");
  await waitFor(() => expect(onUploadStateChange).toHaveBeenLastCalledWith(false));
  expect(change).toHaveBeenCalledWith("https://cdn.example.com/done.webp");
});

it("blocks picker, drop, replacement and removal while locked", async () => {
  const { change } = show({ disabled: true, value: "https://cdn.example.com/old.webp" });
  expect(screen.getByRole("button", { name: "Replace Community profile picture" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Remove Community profile picture" })).toBeDisabled();
  const picker = screen.getByLabelText("Community profile picture");
  expect(picker).toBeDisabled();
  const file = new File(["test"], "logo.png", { type: "image/png" });
  fireEvent.drop(
    screen
      .getByRole("button", { name: "Replace Community profile picture" })
      .closest("[data-dropzone]")!,
    { dataTransfer: { files: [file] } },
  );
  fireEvent.change(picker, { target: { files: [file] } });
  await Promise.resolve();
  expect(upload).not.toHaveBeenCalled();
  expect(change).not.toHaveBeenCalled();
});
