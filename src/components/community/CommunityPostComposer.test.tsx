import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { CommunityPostComposer } from "./CommunityPostComposer";
const product = { title: "Makers", kind: "paid_community" };

it("publishes text, pin and multiple resource links, then clears a successful draft", async () => {
  const onPublish = vi.fn().mockResolvedValue(undefined);
  render(
    <CommunityPostComposer
      product={product}
      channelName="General"
      disabled={false}
      publishing={false}
      onPublish={onPublish}
    />,
  );
  expect(screen.getByRole("button", { name: "Publish update" })).toBeDisabled();
  fireEvent.change(screen.getByLabelText("Post text"), { target: { value: "Welcome makers" } });
  for (const [button, label, url] of [
    ["Add document link", "Guide", "https://example.com/guide.pdf"],
    ["Add media link", "Video", "https://example.com/welcome.mp4"],
  ]) {
    fireEvent.click(screen.getByRole("button", { name: button }));
    fireEvent.change(screen.getByLabelText("Attachment label"), { target: { value: label } });
    fireEvent.change(screen.getByLabelText("Attachment URL"), {
      target: { value: "http://example.com" },
    });
    expect(screen.getByRole("button", { name: /^Add$/ })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Publish update" })).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Attachment URL"), { target: { value: url } });
    fireEvent.click(screen.getByRole("button", { name: /^Add$/ }));
  }
  fireEvent.click(screen.getByRole("button", { name: "Pin this update to the top" }));
  fireEvent.click(screen.getByRole("button", { name: "Publish update" }));
  await waitFor(() =>
    expect(onPublish).toHaveBeenCalledWith({
      body: "Welcome makers",
      pinned: true,
      resources: [
        { label: "Guide", url: "https://example.com/guide.pdf" },
        { label: "Video", url: "https://example.com/welcome.mp4" },
      ],
    }),
  );
  await waitFor(() => expect(screen.getByLabelText("Post text")).toHaveValue(""));
  expect(screen.queryByText("Guide")).not.toBeInTheDocument();
});

it("keeps the draft on a failed publish and blocks changes while publishing", async () => {
  const onPublish = vi.fn().mockRejectedValue(new Error("Network failed"));
  const props = { product, channelName: "General", disabled: false, publishing: false, onPublish };
  const { rerender } = render(<CommunityPostComposer {...props} />);
  fireEvent.change(screen.getByLabelText("Post text"), { target: { value: "Keep this draft" } });
  fireEvent.click(screen.getByRole("button", { name: "Publish update" }));
  await waitFor(() => expect(onPublish).toHaveBeenCalledOnce());
  expect(screen.getByLabelText("Post text")).toHaveValue("Keep this draft");
  rerender(<CommunityPostComposer {...props} publishing />);
  expect(screen.getByLabelText("Post text")).toBeDisabled();
  expect(screen.getByRole("button", { name: "Publish update" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Add link" })).toBeDisabled();
});
