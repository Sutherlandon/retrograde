// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import type { AccountActionResult } from "~/routes/app/admin.accounts";

const fetcher = vi.hoisted(() => ({ data: undefined as unknown, submitted: 0 }));
vi.mock("react-router", () => ({
  useFetcher: () => ({
    data: fetcher.data,
    Form: ({ children, ...props }: React.FormHTMLAttributes<HTMLFormElement>) => (
      <form {...props} onSubmit={(event) => { event.preventDefault(); fetcher.submitted += 1; }}>{children}</form>
    ),
  }),
}));

import ManageAccounts from "./ManageAccounts";

const accounts = [
  { userId: "u1", email: "dana@example.com", username: "dana", invited: false },
  { userId: "u2", email: "sam@example.com", username: "Sam", invited: true },
];

function show(data?: AccountActionResult) {
  fetcher.data = data;
  render(<ManageAccounts accounts={accounts} currentUserId="u1" />);
}

beforeEach(() => {
  fetcher.submitted = 0;
});

describe("ManageAccounts", () => {
  it("offers reset and remove for other people, and a password change for yourself", () => {
    show();
    expect(screen.getAllByText("Reset password")).toHaveLength(1);
    expect(screen.getAllByText("Remove")).toHaveLength(1);
    expect(screen.getByText("Change password")).toHaveAttribute("href", expect.stringContaining("/auth/change-password"));
    expect(screen.getByText("has a temporary password")).toBeInTheDocument();
  });

  it("shows a temporary password once it is issued", () => {
    show({ issued: { email: "sam@example.com", temporaryPassword: "k3Fp-9sTq-XwLe-7bHn" } });
    expect(screen.getByRole("status")).toHaveTextContent("k3Fp-9sTq-XwLe-7bHn");
  });

  it("explains why something was refused", () => {
    show({ error: "sam@example.com already has an account." });
    expect(screen.getByRole("alert")).toHaveTextContent("already has an account");
  });

  it("asks before removing someone", () => {
    show();
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    fireEvent.click(screen.getByText("Remove"));
    expect(fetcher.submitted).toBe(0);
    confirm.mockReturnValue(true);
    fireEvent.click(screen.getByText("Remove"));
    expect(fetcher.submitted).toBe(1);
  });
});
