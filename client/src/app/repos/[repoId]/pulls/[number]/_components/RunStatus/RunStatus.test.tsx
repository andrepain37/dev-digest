import { describe, it, expect, afterEach, vi } from "vitest";
import { render, cleanup, fireEvent } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import messages from "../../../../../../../../messages/en/prReview.json";

vi.mock("../../../../../../../lib/hooks/reviews", () => ({
  useRunEvents: () => ({
    events: [{ runId: "a", seq: 1, kind: "info", t: "12:00:00", timestamp: Date.now() - 5000,
      msg: "Waiting for OpenRouter", data: { timeoutMs: 90000 } },
      { runId: "d", seq: 2, kind: "info", t: "12:00:00", timestamp: Date.now() - 181000,
        msg: "Generating response", data: { warnAfterMs: 180000 } }],
    running: true, offline: ["b"],
  }),
}));

import { RunStatus } from "./RunStatus";

afterEach(cleanup);

function renderWithIntl(ui: React.ReactElement) {
  return render(
    <NextIntlClientProvider locale="en" messages={{ prReview: messages }}>
      {ui}
    </NextIntlClientProvider>,
  );
}

describe("RunStatus", () => {
  it("shows the wait since the server event and distinguishes disconnected agents", () => {
    const onCancel = vi.fn();
    const { getByText, getAllByText } = renderWithIntl(<RunStatus onCancel={onCancel} runs={[
      { run_id: "a", agent_name: "Security", agent_id: null, ran_at: null },
      { run_id: "b", agent_name: "Performance", agent_id: null, ran_at: null },
      { run_id: "c", agent_name: "General", agent_id: null, ran_at: null, queued: true },
      { run_id: "d", agent_name: "Slow", agent_id: null, ran_at: null },
    ]} />);
    expect(getByText("Slow").parentElement?.textContent).toContain("Taking longer than usual");
    expect(getByText("Slow").parentElement?.textContent).toContain("3:01");
    fireEvent.click(getAllByText("Cancel")[1]!);
    expect(onCancel).toHaveBeenCalledWith("b");
    expect(getByText("General").parentElement?.textContent).toContain("Queued");
    expect(getByText("Security").parentElement?.textContent).toContain("5s of 90s");
    expect(getByText("Performance").parentElement?.textContent).toContain("Reconnecting");
    expect(getByText(/\[Security\] Waiting for OpenRouter/)).toBeTruthy();
  });

  it("renders nothing when there are no run ids", () => {
    const { container } = renderWithIntl(<RunStatus runs={[]} />);
    expect(container.firstChild).toBeNull();
  });
});
