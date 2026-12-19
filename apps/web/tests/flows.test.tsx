import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => ({ default: ({ href, children, ...p }: { href: string; children: React.ReactNode }) => <a href={href} {...p}>{children}</a> }));
const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, replace: vi.fn() }), useSearchParams: () => new URLSearchParams(), usePathname: () => "/" }));

import { Player } from "@/components/Player";
import { AuthForm } from "@/components/AuthForm";
import { AuthProvider } from "@/lib/auth";

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const wrap = (ui: React.ReactNode) => render(<QueryClientProvider client={new QueryClient()}><AuthProvider>{ui}</AuthProvider></QueryClientProvider>);
afterEach(() => { vi.restoreAllMocks(); push.mockReset(); });

describe("Player", () => {
  it("shows the backend's subscription error and a plans link", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (url) =>
      String(url).includes("/playback/authorize")
        ? json(403, { success: false, error: { code: "SUBSCRIPTION_EXPIRED", message: "Your subscription has expired. Renew to continue watching." } })
        : json(401, { success: false, error: { code: "REFRESH_TOKEN_MISSING", message: "x" } }));
    render(<Player contentId="c1" title="Neon Horizon" />);
    expect(await screen.findByText("Subscription needed")).toBeInTheDocument();
    expect(screen.getByText("SUBSCRIPTION_EXPIRED")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "View plans" })).toHaveAttribute("href", "/plans");
  });

  it("authorizes, redeems the one-time token and plays the signed URL", async () => {
    const f = vi.spyOn(globalThis, "fetch").mockImplementation(async (url) => {
      const u = String(url);
      if (u.includes("/authorize")) return json(201, { success: true, data: { sessionId: "s1", playbackToken: "tok", resumePositionSec: 42 } });
      if (u.includes("/redeem")) return json(200, { success: true, data: { streamUrl: "http://api/api/v1/stream/s1?exp=1&sig=x" } });
      return json(200, { success: true, data: {} });
    });
    render(<Player contentId="c1" title="Neon Horizon" />);
    const video = await screen.findByLabelText("Video player: Neon Horizon");
    expect(video).toHaveAttribute("src", "http://api/api/v1/stream/s1?exp=1&sig=x");
    const authorizeCall = f.mock.calls.find(([u]) => String(u).includes("/authorize"))!;
    expect((authorizeCall[1]!.headers as Record<string, string>)["idempotency-key"]).toBeTruthy();
    expect(screen.getByText(/Resuming from 0m 42s/)).toBeInTheDocument();
  });

  it("explains device limits", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(json(409, { success: false, error: { code: "DEVICE_LIMIT_REACHED", message: "Your plan allows 1 simultaneous stream(s)." } }));
    render(<Player contentId="c1" title="X" />);
    expect(await screen.findByText("Too many devices")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Manage devices" })).toBeInTheDocument();
  });
});

describe("AuthForm", () => {
  it("validates input client-side before calling the API", async () => {
    const f = vi.spyOn(globalThis, "fetch").mockResolvedValue(json(401, { success: false, error: { code: "REFRESH_TOKEN_MISSING", message: "x" } }));
    wrap(<AuthForm mode="register" />);
    await userEvent.type(screen.getByLabelText("Email"), "not-an-email");
    await userEvent.type(screen.getByLabelText("Password"), "short");
    await userEvent.click(screen.getByRole("button", { name: "Create account" }));
    expect(await screen.findByText("Name is required")).toBeInTheDocument();
    expect(screen.getByText("Enter a valid email")).toBeInTheDocument();
    expect(screen.getByText("At least 8 characters")).toBeInTheDocument();
    expect(f.mock.calls.some(([u]) => String(u).includes("/auth/register"))).toBe(false);
  });

  it("logs in and routes staff to their workspace; shows server errors", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
      const u = String(url);
      if (u.includes("/auth/refresh")) return json(401, { success: false, error: { code: "REFRESH_TOKEN_MISSING", message: "x" } });
      const body = JSON.parse(String(init?.body ?? "{}"));
      if (body.password === "wrong") return json(401, { success: false, error: { code: "INVALID_CREDENTIALS", message: "Email or password is incorrect" } });
      return json(200, { success: true, data: { accessToken: "a", user: { id: "u", email: body.email, name: "Mo", role: "MEDIA_OPS" } } });
    });
    wrap(<AuthForm mode="login" />);
    await userEvent.type(screen.getByLabelText("Email"), "mediaops@streamsphere.test");
    await userEvent.type(screen.getByLabelText("Password"), "wrong");
    await userEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Email or password is incorrect");
    await userEvent.clear(screen.getByLabelText("Password"));
    await userEvent.type(screen.getByLabelText("Password"), "Demo@12345");
    await userEvent.click(screen.getByRole("button", { name: "Sign in" }));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/media-ops"));
  });
});
