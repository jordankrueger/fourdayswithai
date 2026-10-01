import { formEmail, readForm, redirect as signupRedirect, reply as signupReply, signup } from "../_shared/listmonk-signup.js";
import { fourdaysConfig } from "../_shared/fourdays-config.js";

export interface Env {
  RESEND_API_KEY: string;
  FORM_TO: string;
  FORM_FROM: string;
  // Newsletter signup (see functions/_shared/fourdays-config.js). Any missing -> 503.
  FOURDAYS_LISTMONK_API_TOKEN?: string; // secret
  FOURDAYS_CONFIRMATION_TEMPLATE_ID?: string;
  FOURDAYS_ALLOWED_HOSTS?: string; // comma-separated hostnames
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

const unavailable = () =>
  signupReply("We could not complete your signup. Please return to the form and try again.", 503);

// Newsletter signup: double opt-in through the shared helper. Selected by the form's action
// (`/api/submit?_topic=newsletter`) so the body can be size-capped before it is read.
async function newsletter(context: PagesFunctionContext) {
  const config = fourdaysConfig(context.env);
  if (!config) return unavailable();
  if (!config.hosts.includes(new URL(context.request.url).hostname))
    return signupReply("Please subscribe at fourdayswithai.com.", 404);
  const { form, error } = await readForm(context.request);
  if (error) return error;
  // Honeypot: any filled value (including repeats) is a bot. Same answer as a real signup.
  if (form!.getAll("_gotcha").some((v) => v.trim())) return signupRedirect("/thanks");
  const email = formEmail(form!);
  if (!email) return signupReply("Please enter a valid email address.", 400);
  try {
    const outcome = await signup(email, config.signup);
    if (outcome === "unsubscribed")
      return signupReply(
        "We could not reactivate this subscription. Please email hello@jobseekersunion.org for help.",
        409,
      );
    return signupRedirect("/thanks");
  } catch (err) {
    // Step and status only: never log the address or the token.
    const e = err as Error;
    console.error("Newsletter signup service unavailable:", e?.name, e?.message);
    return unavailable();
  }
}

export const onRequestPost = async (context: PagesFunctionContext) => {
  const { env } = context;
  if (new URL(context.request.url).searchParams.get("_topic") === "newsletter")
    return newsletter(context);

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

  if (!looksLikeEmail(email)) {
    return new Response("Invalid submission", { status: 400 });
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
