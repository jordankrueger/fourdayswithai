// @ts-nocheck -- the Listmonk model helper is plain JS shared with the JSU repo.
import { afterEach, expect, test, vi } from "vitest";
import { onRequestPost } from "./submit";
import { listmonk, subscriber, uuid } from "../../tests/helpers/listmonk-model.js";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const HOST = "fourdayswithai.com";
const env = {
  FOURDAYS_LISTMONK_API_TOKEN: "test-token",
  FOURDAYS_CONFIRMATION_TEMPLATE_ID: "31",
  FOURDAYS_ALLOWED_HOSTS: "fourdayswithai.com, WWW.fourdayswithai.com",
  RESEND_API_KEY: "re_test",
  FORM_TO: "a@example.org",
  FORM_FROM: "b@example.org",
};
const LIST_ID = 8;
const LIST_UUID = "6e0c47d6-7121-4b4b-8add-043f06a5131f";
const path = "/api/submit?_topic=newsletter";
const model = (options = {}) => listmonk({ listId: LIST_ID, apiUser: "fourdays-signup", token: "test-token", ...options });
const post = (fields, e = env, { host = HOST, headers = {} } = {}) => ({
  env: e,
  request: new Request(`https://${host}${path}`, {
    method: "POST",
    headers: { Origin: `https://${host}`, ...headers },
    body: new URLSearchParams(fields),
  }),
});
const run = (email = "test@example.org", e = env, extra) => onRequestPost(post({ email }, e, extra));
const get = "GET /api/subscribers", create = "POST /api/subscribers", attach = "PUT /api/subscribers/lists", tx = "POST /api/tx";
const seq = (s) => s.calls.map((c) => `${c.method} ${c.url.pathname}`);
const member = (status) => ({ id: LIST_ID, subscription_status: status });

test("new signup creates with no lists, attaches only list 8, sends one confirmation", async () => {
  const s = model();
  const res = await run(" test@example.org ".trim());
  expect(res.status).toBe(303);
  expect(res.headers.get("Location")).toBe("/thanks");
  expect(seq(s)).toEqual([get, create, get, attach, get, tx]);
  expect(s.calls.find((c) => c.method === "POST" && c.url.pathname === "/api/subscribers").body).toEqual({ email: "test@example.org", name: "", status: "enabled", lists: [], preconfirm_subscriptions: false });
  expect(s.shared).toHaveLength(0);
  expect(s.calls.find((c) => c.url.pathname === "/api/subscribers/lists").body).toEqual({ ids: [42], action: "add", target_list_ids: [LIST_ID], status: "" });
  expect(s.messages).toEqual([{
    subscriber_email: "test@example.org", template_id: 31, subscriber_mode: "default", messenger: "email", content_type: "html",
    from_email: "4 Days with AI <updates@jobseekersunion.org>", subject: "Confirm your 4 Days with AI updates",
    data: { confirmation_url: `https://newsletter.campaign.help/subscription/optin/${uuid}?l=${LIST_UUID}` },
  }]);
  expect(s.calls.some((c) => c.url.pathname.includes("public"))).toBe(false);
});

test("two submissions for the same new address send exactly one message", async () => {
  const s = model();
  expect((await run()).status).toBe(303);
  expect((await run()).status).toBe(303);
  expect(s.messages).toHaveLength(1);
  expect(s.records).toHaveLength(1);
});

test("an existing address keeps its profile and other lists; pending/confirmed get nothing", async () => {
  const other = { id: 5, subscription_status: "confirmed" };
  const s = model({ initial: [subscriber([other])] });
  await run("TEST@example.org");
  expect(s.records[0]).toEqual(subscriber([other, member("unconfirmed")]));
  expect(s.messages).toHaveLength(1);
  for (const status of ["unconfirmed", "confirmed"]) {
    const original = subscriber([member(status)]);
    const t = model({ initial: [original] });
    expect((await run()).status).toBe(303);
    expect(t.records).toEqual([original]);
    expect(t.messages).toHaveLength(0);
    expect(seq(t)).toEqual([get]);
  }
});

test("an unsubscribed address is not re-enabled and gets a 409", async () => {
  const original = subscriber([member("unsubscribed")]);
  const s = model({ initial: [original] });
  const res = await run();
  expect(res.status).toBe(409);
  expect(s.records).toEqual([original]);
  expect(s.messages).toHaveLength(0);
});

// Each stage must be REACHED (the last recorded call is the failing one); asserted outside the mock.
test.each([
  ["lookup", [], [get]],
  ["create", [], [get, create, get]],
  ["attach", [subscriber()], [get, attach]],
  ["send", [subscriber()], [get, attach, get, tx]],
])("%s failure sends no confirmation and answers 503", async (stage, initial, sequence) => {
  const failing = { lookup: get, create, attach, send: tx }[stage];
  const s = model({ initial, fail: (url, method) => `${method} ${url.pathname}` === failing });
  const res = await run();
  expect(seq(s)).toEqual(sequence);
  expect(s.messages).toHaveLength(0);
  expect(res.status).toBe(503);
});

test("every missing or malformed binding answers 503 before any request", async () => {
  const s = model();
  const broken = [
    ...["FOURDAYS_LISTMONK_API_TOKEN", "FOURDAYS_ALLOWED_HOSTS", "FOURDAYS_CONFIRMATION_TEMPLATE_ID"].map((k) => ({ ...env, [k]: undefined })),
    { ...env, FOURDAYS_ALLOWED_HOSTS: " , " },
    { ...env, FOURDAYS_CONFIRMATION_TEMPLATE_ID: "0" },
    { ...env, FOURDAYS_CONFIRMATION_TEMPLATE_ID: "1.5" },
    { ...env, FOURDAYS_CONFIRMATION_TEMPLATE_ID: "abc" },
  ];
  for (const e of broken) expect((await run("test@example.org", e)).status).toBe(503);
  expect((await onRequestPost({ request: post({ email: "test@example.org" }).request })).status).toBe(503);
  expect(s.fetch).not.toHaveBeenCalled();
});

test("only allow-listed hostnames are served", async () => {
  const s = model();
  for (const host of ["fourdayswithai.pages.dev", "x.fourdayswithai.pages.dev", "fourdayswithai.com.evil.example"])
    expect((await run("test@example.org", env, { host })).status).toBe(404);
  expect(s.fetch).not.toHaveBeenCalled();
  // The honeypot answers before any service request, so a 303 proves the host was accepted.
  for (const host of ["fourdayswithai.com", "www.fourdayswithai.com"])
    expect((await onRequestPost(post({ email: "test@example.org", _gotcha: "bot" }, env, { host }))).status).toBe(303);
  expect(s.fetch).not.toHaveBeenCalled();
});

const raw = (pairs) => ({
  env,
  request: new Request(`https://${HOST}${path}`, { method: "POST", headers: { Origin: `https://${HOST}`, "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(pairs).toString() }),
});
test.each([
  ["a 201-character value", [["email", "test@example.org"], ["_gotcha", "x".repeat(201)]]],
  ["two values", [["email", "test@example.org"], ["_gotcha", "bot"], ["_gotcha", "bot2"]]],
  ["one empty and one filled", [["email", "test@example.org"], ["_gotcha", ""], ["_gotcha", "bot"]]],
  ["a whitespace-prefixed value", [["email", "test@example.org"], ["_gotcha", "  bot"]]],
])("honeypot: %s is a bot: 303 /thanks, no service call", async (_l, pairs) => {
  const s = model();
  const res = await onRequestPost(raw(pairs));
  expect(res.status).toBe(303);
  expect(res.headers.get("Location")).toBe("/thanks");
  expect(s.fetch).not.toHaveBeenCalled();
});

test("an empty honeypot is not a bot", async () => {
  const s = model();
  expect((await onRequestPost(raw([["email", "test@example.org"], ["_gotcha", "  "]]))).status).toBe(303);
  expect(s.messages).toHaveLength(1);
});

test("origin, content type, size and email checks run before any service request", async () => {
  const s = model();
  expect((await run("not an email")).status).toBe(400);
  expect((await run("test@example.org", env, { headers: { Origin: "https://other.example" } })).status).toBe(403);
  expect((await run("test@example.org", env, { headers: { "Content-Type": "application/json" } })).status).toBe(415);
  expect((await run("test@example.org", env, { headers: { "Content-Length": "9000" } })).status).toBe(413);
  expect((await onRequestPost(raw([["email", "test@example.org"], ["pad", "x".repeat(9000)]]))).status).toBe(413);
  expect((await onRequestPost({ env, request: new Request(`https://${HOST}${path}`, { method: "POST", headers: { Origin: `https://${HOST}`, "Content-Type": "application/x-www-form-urlencoded" }, body: "email=a%40example.org&email=b%40example.org" }) })).status).toBe(400);
  expect(s.fetch).not.toHaveBeenCalled();
});

test("the old public-subscription route and client-supplied list ids are never used", async () => {
  const s = model();
  await onRequestPost(post({ email: "test@example.org", list_uuids: "x", lists: "1" }));
  expect(s.calls.every((c) => !c.url.pathname.includes("public"))).toBe(true);
  expect(s.messages[0].data.confirmation_url).toContain(`l=${LIST_UUID}`);
});

test("the confirmation template carries the link variable and avoids banned wording", async () => {
  const { readFileSync } = await import("node:fs");
  const html = readFileSync(new URL("../../email/fourdays-confirmation.html", import.meta.url), "utf8");
  expect(html).toContain("{{ .Tx.Data.confirmation_url }}");
  expect(html).toContain("#4f46e5");
  expect(html).not.toMatch(/member|join/i);
});
