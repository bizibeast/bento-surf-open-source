import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { CommunityIdentity } from "./CommunityIdentity";

const product = {
  kind: "paid_community",
  title: "Maya's maker community",
  cover_url: "https://cdn.example.com/cover.jpg",
  settings: { communityAvatarUrl: "https://cdn.example.com/avatar.jpg" },
};

it("shows the community's own identity and keeps actions with the header", () => {
  render(
    <CommunityIdentity
      product={product}
      headingLevel={1}
      subtitle="Make things together"
      actions={<button>Join community</button>}
    />,
  );
  expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(product.title);
  expect(screen.getByRole("img", { name: `${product.title} cover` })).toHaveAttribute(
    "src",
    product.cover_url,
  );
  expect(screen.getByRole("img", { name: `${product.title} profile picture` })).toHaveAttribute(
    "src",
    product.settings.communityAvatarUrl,
  );
  expect(screen.getByRole("button", { name: "Join community" })).toBeVisible();
});

it("falls back after image failures and recovers when a different community is selected", () => {
  const { rerender } = render(<CommunityIdentity product={product} />);
  fireEvent.error(screen.getByRole("img", { name: `${product.title} profile picture` }));
  fireEvent.error(screen.getByRole("img", { name: `${product.title} cover` }));
  expect(screen.queryByRole("img")).not.toBeInTheDocument();
  expect(screen.getByLabelText("Community profile picture placeholder")).toHaveTextContent("M");
  rerender(
    <CommunityIdentity
      product={{
        ...product,
        title: "Another group",
        settings: { communityAvatarUrl: "https://cdn.example.com/another.jpg" },
      }}
    />,
  );
  expect(screen.getByRole("img", { name: "Another group profile picture" })).toHaveAttribute(
    "src",
    "https://cdn.example.com/another.jpg",
  );
});

it("keeps a missing-image membership and very long name readable", () => {
  const name = "A".repeat(180);
  render(<CommunityIdentity product={{ kind: "membership", title: name, settings: {} }} />);
  expect(screen.getByRole("heading")).toHaveTextContent(name);
  expect(screen.queryByRole("img")).not.toBeInTheDocument();
  expect(screen.getByText("Membership")).toBeVisible();
});

it("offers separate edit controls only when the creator supplies them", () => {
  const avatar = vi.fn();
  const cover = vi.fn();
  const { rerender } = render(
    <CommunityIdentity
      product={{ ...product, cover_url: null }}
      onEditAvatar={avatar}
      onEditCover={cover}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Edit community profile picture" }));
  fireEvent.click(screen.getByRole("button", { name: "Edit community cover" }));
  expect(avatar).toHaveBeenCalledOnce();
  expect(cover).toHaveBeenCalledOnce();
  rerender(<CommunityIdentity product={product} />);
  expect(screen.queryByRole("button")).not.toBeInTheDocument();
});
