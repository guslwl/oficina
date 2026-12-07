import { mockIPC } from "@tauri-apps/api/mocks";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import App from "./App";

describe("App", () => {
  it("renderiza o título e o formulário de saudação", () => {
    render(<App />);

    expect(screen.getByRole("heading", { name: /welcome to tauri \+ react/i })).toBeInTheDocument();
    expect(screen.getByPlaceholderText("Enter a name...")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /greet/i })).toBeInTheDocument();
  });

  it("chama o comando Tauri greet e exibe a resposta", async () => {
    const user = userEvent.setup();

    mockIPC((cmd, args) => {
      if (cmd === "greet") {
        const { name } = args as { name: string };
        return `Hello, ${name}! You've been greeted from Rust!`;
      }
      return undefined;
    });

    render(<App />);

    await user.type(screen.getByPlaceholderText("Enter a name..."), "Oficina");
    await user.click(screen.getByRole("button", { name: /greet/i }));

    expect(
      await screen.findByText("Hello, Oficina! You've been greeted from Rust!"),
    ).toBeInTheDocument();
  });
});
