import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ContentCard } from "@/components/ContentCard";
import { Badge, ErrorState, Pager, statusTone } from "@/components/States";
import { Bars } from "@/components/Bars";
import { can, duration, money } from "@/lib/format";
import type { ContentCard as Card } from "@/lib/types";

vi.mock("next/link", () => ({ default: ({ href, children, ...p }: { href: string; children: React.ReactNode }) => <a href={href} {...p}>{children}</a> }));

const item: Card = { id: "c1", slug: "neon-horizon", title: "Neon Horizon", type: "MOVIE", synopsis: "x", releaseYear: 2024, durationSec: 7680, maturityRating: "PG-13", posterUrl: "/posters/neon-horizon.jpg", backdropUrl: null, genres: [{ name: "Sci-Fi", slug: "sci-fi" }], requiredTier: 3 };

describe("ContentCard", () => {
  it("links to details with an accessible label, progress and plan badge", () => {
    render(<ContentCard item={item} progress={40} />);
    const link = screen.getByRole("link", { name: "Neon Horizon (Movie, 2024)" });
    expect(link).toHaveAttribute("href", "/title/neon-horizon");
    expect(screen.getByLabelText("40% watched")).toBeInTheDocument();
    expect(screen.getByText("PREMIUM")).toBeInTheDocument();
  });
});

describe("state components", () => {
  it("ErrorState shows the API error code and retries", async () => {
    const retry = vi.fn();
    render(<ErrorState error={{ message: "Your subscription has expired", code: "SUBSCRIPTION_EXPIRED" }} onRetry={retry} />);
    expect(screen.getByRole("alert")).toHaveTextContent("SUBSCRIPTION_EXPIRED");
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(retry).toHaveBeenCalledOnce();
  });

  it("Pager disables navigation at the edges", async () => {
    const onPage = vi.fn();
    render(<Pager page={1} totalPages={3} onPage={onPage} />);
    expect(screen.getByRole("button", { name: "Previous" })).toBeDisabled();
    await userEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(onPage).toHaveBeenCalledWith(2);
  });

  it("maps statuses to tones and renders bars", () => {
    expect(statusTone("EXPIRED")).toBe("red");
    expect(statusTone("ACTIVE")).toBe("green");
    render(<><Badge tone="green">ACTIVE</Badge><Bars label="Plans" data={[{ name: "Basic", value: 2 }]} /></>);
    expect(screen.getByLabelText("Plans")).toHaveTextContent("Basic");
  });
});

describe("format helpers", () => {
  it("formats durations, money and role checks", () => {
    expect(duration(7680)).toBe("2h 8m");
    expect(duration(1500)).toBe("25m");
    expect(money(1299)).toBe("$12.99");
    expect(can("ADMIN", "MEDIA_OPS")).toBe(true);
    expect(can("VIEWER", "MEDIA_OPS")).toBe(false);
    expect(can(undefined, "VIEWER")).toBe(false);
  });
});
