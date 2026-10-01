// Copied verbatim from jordankrueger/jobseekersunion functions/_shared/listmonk-signup.js at commit d1fe643bc742e9666b94bd2af2ced9f6fa6138a8.
// Delete this copy when the sites move into that monorepo.
// Shared double-opt-in signup flow for the JSU and Hiring Pledge Functions. Not a route: it
// exports no onRequest*. Rules (see docs/jsu-sender-release-gate.md), none optional:
//  - create subscribers with NO lists: Listmonk v6 sends the shared opt-in email on any create with lists
//  - attach the list with PUT /api/subscribers/lists, status "" (inserts unconfirmed, keeps existing state)
//  - never resend to an address that is already pending; never touch global profiles or other lists
//  - send by subscriber_email; redirect "manual" (Workers throws on "error")
export const newsletterUrl = "https://newsletter.campaign.help";
export const reply = (text, status) =>
  new Response(text, {
    status,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
export const redirect = (path) =>
  new Response(null, {
    status: 303,
    headers: { Location: path, "Cache-Control": "no-store" },
  });

// Same-origin, urlencoded, size-capped form read. Returns {form} or {error: Response}.
export async function readForm(request, maxBytes = 4096) {
  if (request.headers.get("Origin") !== new URL(request.url).origin)
    return {
      error: reply("Please subscribe using the form on this website.", 403),
    };
  if (Number(request.headers.get("Content-Length")) > maxBytes)
    return { error: reply("The submission is too large.", 413) };
  if (
    request.headers.get("Content-Type")?.split(";")[0].trim() !==
    "application/x-www-form-urlencoded"
  )
    return { error: reply("Use the subscription form to sign up.", 415) };
  try {
    const reader = request.body?.getReader();
    if (!reader)
      return { error: reply("Please enter a valid email address.", 400) };
    const chunks = [];
    let size = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel();
        return { error: reply("The submission is too large.", 413) };
      }
      chunks.push(value);
    }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return { form: new URLSearchParams(new TextDecoder().decode(bytes)) };
  } catch {
    return { error: reply("Please enter a valid email address.", 400) };
  }
}

// The one email in a form, trimmed, or "" if absent, repeated, malformed or too long.
export function formEmail(form) {
  const raw = form.get("email");
  const email = typeof raw === "string" ? raw.trim() : "";
  return form.getAll("email").length === 1 &&
    email.length <= 254 &&
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
    ? email
    : "";
}

// A single value with whitespace collapsed (no line breaks reach an email), or "" if absent, repeated or too long.
export function field(form, name, max) {
  const all = form.getAll(name);
  const v = all.length === 1 ? all[0].replace(/\s+/g, " ").trim() : "";
  return v.length <= max ? v : "";
}

function checkSubscriber(sub, listId) {
  if (
    !Number.isSafeInteger(sub.id) ||
    sub.id < 1 ||
    !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(sub.uuid) ||
    !["enabled", "disabled", "blocklisted"].includes(sub.status) ||
    !Array.isArray(sub.lists)
  )
    throw new Error("Invalid subscriber response");
  const memberships = sub.lists.filter((l) => l?.id === listId);
  if (
    memberships.length > 1 ||
    memberships.some(
      (l) =>
        !["unconfirmed", "confirmed", "unsubscribed"].includes(
          l.subscription_status,
        ),
    )
  )
    throw new Error("Invalid membership response");
  return memberships[0]?.subscription_status;
}

// Existing confirmed/suppressed records are never changed. Reactivation is a
// separate, consent-sensitive operation rather than a side effect of signup.
// Returns "ok", "unsubscribed", or undefined (keep going).
function existingOutcome(sub, membership) {
  if (sub.status !== "enabled" || membership === "confirmed") return "ok";
  if (membership === "unsubscribed") return "unsubscribed";
}

// cfg: {listId, listUuid, templateId, from, subject, apiUser, apiToken, userAgent, extraData?}
// Resolves "ok" (nothing more to do, or one confirmation queued), "pending" (the address was ALREADY
// unconfirmed on this list and nothing was sent) or "unsubscribed".
// Throws on any service failure; callers log error.name and error.message only.
export async function signup(email, cfg) {
  const { listId, listUuid } = cfg;
  const api = async (path, method = "GET", body) => {
    const response = await fetch(newsletterUrl + path, {
      method,
      headers: {
        "Content-Type": "application/json",
        "User-Agent": cfg.userAgent,
        Authorization: `Basic ${btoa(`${cfg.apiUser}:${cfg.apiToken}`)}`,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      redirect: "manual", // Workers rejects "error"; a 3xx is !ok and throws below, so the token never follows it.
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok)
      throw new Error(
        `Newsletter ${method} ${path.split("?")[0]} returned ${response.status}`,
      );
    return (await response.json()).data;
  };
  const find = async () => {
    const search = `^${email.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`;
    const data = await api(
      `/api/subscribers?${new URLSearchParams({ search, per_page: "100" })}`,
    );
    if (
      !Array.isArray(data?.results) ||
      !Number.isSafeInteger(data.total) ||
      data.total < 0 ||
      data.total > data.results.length
    )
      throw new Error("Incomplete subscriber response");
    // Listmonk search also matches names. Never use a name-only result as the
    // recipient, and never give SQL-query permission to this API identity.
    const matches = data.results.filter(
      (s) =>
        typeof s?.email === "string" &&
        s.email.toLowerCase() === email.toLowerCase(),
    );
    if (matches.length > 1) throw new Error("Ambiguous subscriber response");
    return matches[0];
  };
  let sub = await find();
  if (!sub) {
    try {
      // Create with NO lists (see the top of this file). The list is attached below.
      await api("/api/subscribers", "POST", {
        email,
        name: "",
        status: "enabled",
        lists: [],
        preconfirm_subscriptions: false,
      });
    } catch {
      // A concurrent signup or an ambiguous network outcome may have created
      // the record. Re-read once; never reset an existing global profile.
    }
    sub = await find();
    if (!sub) throw new Error("Subscriber was not created");
  }
  let membership = checkSubscriber(sub, listId);
  let outcome = existingOutcome(sub, membership);
  if (outcome) return outcome;
  // Send only if THIS request moved the address from no membership to pending.
  // An already-pending address gets no resend.
  if (membership === "unconfirmed") return "pending";
  const id = sub.id;
  // Empty status inserts unconfirmed but preserves any concurrent existing
  // membership. Updating the full subscriber would erase other lists.
  if (
    (await api("/api/subscribers/lists", "PUT", {
      ids: [id],
      action: "add",
      target_list_ids: [listId],
      status: "",
    })) !== true
  )
    throw new Error("Membership was not accepted");
  sub = await find();
  if (!sub || sub.id !== id) throw new Error("Subscriber identity changed");
  membership = checkSubscriber(sub, listId);
  outcome = existingOutcome(sub, membership);
  if (outcome) return outcome;
  if (membership !== "unconfirmed")
    throw new Error("Pending membership missing");
  const accepted = await api("/api/tx", "POST", {
    subscriber_email: sub.email,
    subscriber_mode: "default",
    template_id: cfg.templateId,
    from_email: cfg.from,
    subject: cfg.subject,
    messenger: "email",
    content_type: "html",
    // Native double opt-in landing page, restricted to this one list, not an
    // automatic confirmation URL and not a link for every pending newsletter.
    data: {
      ...cfg.extraData,
      confirmation_url: `${newsletterUrl}/subscription/optin/${sub.uuid}?l=${listUuid}`,
    },
  });
  if (accepted !== true) throw new Error("Confirmation was not accepted");
  return "ok";
}
