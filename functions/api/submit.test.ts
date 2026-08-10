import { describe, expect, it, vi, afterEach } from "vitest";
import { onRequestPost } from "./submit";

const env = {
  RESEND_API_KEY: "re_test",
  FORM_TO: "jordan@jordankrueger.com",
  FORM_FROM: "forms@example.com",
};

function buildContext(fields: Record<string, string>) {
  return {
    request: new Request("https://x/api/submit", {
      method: "POST",
      body: new URLSearchParams(fields),
      headers: {
        "content-type": "application/x-www-form-urlencoded",
      },
    }),
    env,
  };
}

describe("onRequestPost", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("sends the submission to Resend and redirects to thanks", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(new Response(null, { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    const response = await onRequestPost(
      buildContext({
        name: "Jordan",
        email: "jordan@example.com",
        message: "Hello",
        _site: "Carrd Starter",
      }),
    );

    expect(fetchMock).toHaveBeenCalledOnce();
    expect(fetchMock).toHaveBeenCalledWith(
      "https://api.resend.com/emails",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({
          Authorization: "Bearer re_test",
          "content-type": "application/json",
        }),
      }),
    );

    const resendBody = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(resendBody).toMatchObject({
      to: env.FORM_TO,
      from: env.FORM_FROM,
    });
    expect(response.status).toBe(303);
    expect(response.headers.get("Location")).toBe("/thanks");
  });

  it("returns 400 and does not fetch when email is missing", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(new Response(null, { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    const response = await onRequestPost(
      buildContext({
        name: "Jordan",
        message: "Hello",
        _site: "Carrd Starter",
      }),
    );

    expect(response.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("subscribes to Listmonk (not Resend) for a newsletter signup", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(new Response(null, { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    const response = await onRequestPost({
      request: new Request("https://x/api/submit", {
        method: "POST",
        body: new URLSearchParams({
          email: "fan@example.com",
          _topic: "newsletter",
          _site: "fourdayswithai.com",
        }),
        headers: { "content-type": "application/x-www-form-urlencoded" },
      }),
      env: {
        ...env,
        LISTMONK_URL: "https://newsletter.campaign.help",
        LISTMONK_LIST_UUID: "list-uuid-123",
      },
    });

    expect(fetchMock).toHaveBeenCalledOnce();
    expect(fetchMock).toHaveBeenCalledWith(
      "https://newsletter.campaign.help/api/public/subscription",
      expect.objectContaining({ method: "POST" }),
    );
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body).toMatchObject({
      email: "fan@example.com",
      list_uuids: ["list-uuid-123"],
    });
    expect(response.status).toBe(303);
    expect(response.headers.get("Location")).toBe("/thanks");
  });

  it("ignores a client-supplied _n8n URL and never fetches it", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(new Response(null, { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const attackerUrl = "https://attacker.example.com/collect";

    const response = await onRequestPost(
      buildContext({
        name: "Jordan",
        email: "jordan@example.com",
        message: "Hello",
        _site: "fourdayswithai.com",
        _n8n: attackerUrl,
      }),
    );

    expect(response.status).toBe(303);
    // Exactly one outbound call — Resend. The handler must never relay to a URL
    // that arrived in the request body.
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(fetchMock).toHaveBeenCalledWith(
      "https://api.resend.com/emails",
      expect.anything(),
    );
    const calledUrls = fetchMock.mock.calls.map((call: unknown[]) => call[0]);
    expect(calledUrls).not.toContain(attackerUrl);
  });

  it("returns 400 when the email is not a plausible address", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(new Response(null, { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    const response = await onRequestPost(
      buildContext({ email: "not-an-email", message: "Hello" }),
    );

    expect(response.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("silently drops honeypot submissions without sending mail", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(new Response(null, { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    const response = await onRequestPost(
      buildContext({
        name: "Bot",
        email: "bot@example.com",
        message: "spam",
        _gotcha: "filled in",
      }),
    );

    expect(fetchMock).not.toHaveBeenCalled();
    expect(response.status).toBe(303);
  });

  it("surfaces a 502 when Resend rejects the send", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(new Response("nope", { status: 422 }));
    vi.stubGlobal("fetch", fetchMock);

    const response = await onRequestPost(
      buildContext({ email: "jordan@example.com", message: "Hello" }),
    );

    expect(response.status).toBe(502);
  });
});
