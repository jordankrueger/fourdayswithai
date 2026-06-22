export interface Env {
  RESEND_API_KEY: string;
  FORM_TO: string;
  FORM_FROM: string;
  // Newsletter (Listmonk) — optional; only needed for sites with a newsletter signup.
  LISTMONK_URL?: string; // e.g. https://newsletter.campaign.help
  LISTMONK_LIST_UUID?: string; // the target list's UUID
}

interface PagesFunctionContext {
  request: Request;
  env: Env;
}

function fieldValue(formData: FormData, key: string): string {
  const value = formData.get(key);
  return typeof value === "string" ? value.trim() : "";
}

function looksLikeUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

const redirect = (to: string) =>
  new Response(null, { status: 303, headers: { Location: to } });

export const onRequestPost = async (context: PagesFunctionContext) => {
  const formData = await context.request.formData();
  const { env } = context;

  const name = fieldValue(formData, "name");
  const email = fieldValue(formData, "email");
  const message = fieldValue(formData, "message");
  const site = fieldValue(formData, "_site");
  const topic = fieldValue(formData, "_topic");
  const n8nWebhook = fieldValue(formData, "_n8n");

  if (!email) {
    return new Response("Invalid submission", { status: 400 });
  }

  // Newsletter signup → Listmonk public (double opt-in) subscription.
  if (topic === "newsletter") {
    if (!env.LISTMONK_URL || !env.LISTMONK_LIST_UUID) {
      console.error("Listmonk env bindings missing — cannot subscribe");
      return new Response("Signup temporarily unavailable", { status: 500 });
    }
    const sub = await fetch(`${env.LISTMONK_URL}/api/public/subscription`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        email,
        name: name || undefined,
        list_uuids: [env.LISTMONK_LIST_UUID],
      }),
    });
    if (!sub.ok) {
      console.error(
        `Listmonk subscribe failed: ${sub.status} for _site=${site || "(none)"}`,
      );
    }
    // Listmonk sends the confirmation email; send the visitor to /thanks regardless.
    return redirect("/thanks");
  }

  // Contact form → email via Resend.
  if (!message) {
    return new Response("Invalid submission", { status: 400 });
  }

  const emailResponse = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${env.RESEND_API_KEY}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      from: env.FORM_FROM,
      to: env.FORM_TO,
      subject: `New message from ${site || env.FORM_TO}`,
      text: `Name: ${name}\nEmail: ${email}\n\n${message}`,
      reply_to: email,
    }),
  });

  // Observability: a failed send shouldn't lose the visitor's message, but it must be
  // visible in `wrangler pages deployment tail`. Never log the API key or response body wholesale.
  if (!emailResponse.ok) {
    console.error(
      `Resend send failed: ${emailResponse.status} for _site=${site || "(none)"}`,
    );
  }

  if (n8nWebhook && looksLikeUrl(n8nWebhook)) {
    try {
      const payload: Record<string, string> = {};
      formData.forEach((v, k) => {
        if (typeof v === "string") payload[k] = v;
      });
      await fetch(n8nWebhook, {
        method: "POST",
        headers: {
          "content-type": "application/json",
        },
        body: JSON.stringify(payload),
      });
    } catch {
      // The webhook is best effort; email delivery remains the primary action.
    }
  }

  return redirect("/thanks");
};
