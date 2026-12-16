import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { AccountProfileEditor } from "./AccountProfileEditor";

const api = vi.hoisted(() => ({ updateProfile: vi.fn(), uploadFile: vi.fn() }));
vi.mock("@/lib/profile.functions", () => api);
vi.mock("@/lib/upload", () => api);

beforeEach(() => vi.resetAllMocks());

function setup() {
  const client = new QueryClient();
  const invalidate = vi.spyOn(client, "invalidateQueries");
  render(
    <QueryClientProvider client={client}>
      <AccountProfileEditor profile={{ username: "ada", display_name: "Ada", avatar_url: null }} />
    </QueryClientProvider>,
  );
  return invalidate;
}

it("saves a trimmed display name without changing the username", async () => {
  const invalidate = setup();
  const input = screen.getByLabelText("Display name");
  const save = screen.getByRole("button", { name: "Save" });
  expect(save).toBeDisabled();
  fireEvent.change(input, { target: { value: "   " } });
  expect(save).toBeDisabled();
  fireEvent.change(input, { target: { value: " Ada Lovelace " } });
  fireEvent.click(save);
  await waitFor(() =>
    expect(api.updateProfile).toHaveBeenCalledWith({ data: { display_name: "Ada Lovelace" } }),
  );
  expect(invalidate).toHaveBeenCalledWith({ queryKey: ["my-profile"] });
  expect(invalidate).toHaveBeenCalledWith({ queryKey: ["workspace-session"] });
});

it("allows retrying a failed photo upload and preserves an unsaved name", async () => {
  setup();
  const url = "https://cdn.bento.surf/avatar.webp";
  api.uploadFile.mockRejectedValueOnce(new Error("Upload failed")).mockResolvedValueOnce(url);
  const input = screen.getByLabelText("Display name");
  fireEvent.change(input, { target: { value: "Draft" } });
  const file = new File(["image"], "avatar.png", { type: "image/png" });
  const choose = () =>
    fireEvent.change(screen.getByLabelText("Profile photo"), { target: { files: [file] } });
  choose();
  await waitFor(() => expect(api.uploadFile).toHaveBeenCalledWith(file, "avatar"));
  await waitFor(() => expect(input).toBeEnabled());
  expect(api.updateProfile).not.toHaveBeenCalled();
  choose();
  await waitFor(() =>
    expect(api.updateProfile).toHaveBeenCalledWith({ data: { avatar_url: url } }),
  );
  expect(input).toHaveValue("Draft");
});
