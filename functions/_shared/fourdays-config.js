// Binding checks and list settings for the newsletter signup in functions/api/submit.ts. Not a route.
const list = {
  listId: 8,
  listUuid: "6e0c47d6-7121-4b4b-8add-043f06a5131f",
  from: "4 Days with AI <updates@jobseekersunion.org>",
  subject: "Confirm your 4 Days with AI updates",
  apiUser: "fourdays-signup",
  userAgent: "FourDays-Signup",
};

// Returns {hosts, signup} for the helper, or null when any binding is missing or malformed
// (the caller then answers 503 and does nothing). Secrets and ids come only from env.
export function fourdaysConfig(env) {
  const templateId = Number(env?.FOURDAYS_CONFIRMATION_TEMPLATE_ID);
  const hosts = String(env?.FOURDAYS_ALLOWED_HOSTS ?? "").split(",").map((h) => h.trim().toLowerCase()).filter(Boolean);
  if (!env?.FOURDAYS_LISTMONK_API_TOKEN || !Number.isSafeInteger(templateId) || templateId < 1 || !hosts.length) return null;
  return { hosts, signup: { ...list, templateId, apiToken: env.FOURDAYS_LISTMONK_API_TOKEN } };
}
