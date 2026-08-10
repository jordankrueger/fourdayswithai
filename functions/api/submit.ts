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

const MAX_NAME = 200;
const MAX_EMAIL = 320;
const MAX_MESSAGE = 5000;

function fieldValue(formData: FormData, key: string, max: number): string {
  const value = formData.get(key);
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function looksLikeEmail(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

const redirect = (to: string) =>
  new Response(null, { status: 303, headers: { Location: to } });

export const onRequestPost = async (context: PagesFunctionContext) => {
  const { env } = context;

  let formData: FormData;
  try {
    formData = await context.request.formData();
  } catch {
    return new Response("Invalid submission", { status: 400 });
  }

  // Honeypot: bots fill every field, humans never see this one. Answer 303 so
  // the bot cannot tell it was rejected.
  if (fieldValue(formData, "_gotcha", 100)) {
    return redirect("/thanks");
  }

  const name = fieldValue(formData, "name", MAX_NAME);
  const email = fieldValue(formData, "email", MAX_EMAIL);
  const message = fieldValue(formData, "message", MAX_MESSAGE);
  const site = fieldValue(formData, "_site", 100);
  const topic = fieldValue(formData, "_topic", 100);

  if (!looksLikeEmail(email)) {
    return new Response("Invalid submission", { status: 400 });
  }

  // Newsletter signup → Listmonk public (double opt-in) subscription.
  // The Listmonk URL comes from an env binding, never from the request.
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
      text: `Name: ${name || "(not given)"}\nEmail: ${email}\n\n${message}`,
      reply_to: email,
    }),
  });

  // Observability: a failed send shouldn't lose the visitor's message, but it must be
  // visible in `wrangler pages deployment tail`. Never log the API key or response body wholesale.
  if (!emailResponse.ok) {
    console.error(
      `Resend send failed: ${emailResponse.status} for _site=${site || "(none)"}`,
    );
    return new Response("Could not send your message. Please try again.", {
      status: 502,
    });
  }

  return redirect("/thanks");
};
