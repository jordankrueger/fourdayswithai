import {expect, vi} from "vitest";

// A model of the Listmonk v6.0.0 contract the signup helper depends on (see
// docs/jsu-sender-release-gate.md): add with an empty status keeps an existing
// membership; creating WITH lists sends the shared opt-in notification; the
// transactional queue accepts a message. Also records Resend notification calls.
export const uuid = "10000000-0000-4000-8000-000000000001";
export const json = (data, status = 200) => new Response(JSON.stringify({data}), {status});
export const subscriber = (lists = [], extra = {}) => ({id:42, uuid, email:"test@example.org", name:"Existing name", attribs:{keep:true}, status:"enabled", lists, ...extra});

export function listmonk({listId, apiUser, token, initial = [], ...options}) {
  const records = structuredClone(initial);
  const messages = [], shared = [], calls = [], resend = [];
  const fetch = vi.fn(async (input, init = {}) => {
    const url = new URL(input);
    const method = init.method ?? "GET";
    const body = init.body ? JSON.parse(init.body) : null;
    if (url.origin === "https://api.resend.com") {
      resend.push({url, method, body, headers:init.headers});
      calls.push({url, method, body});
      return options.resendFails ? new Response("no", {status:500}) : json({id:"x"});
    }
    calls.push({url, method, body, headers:init.headers});
    expect(url.origin).toBe("https://newsletter.campaign.help");
    expect(init.redirect).toBe("manual"); // Cloudflare Workers throws on "error".
    expect(init.headers.Authorization).toBe(`Basic ${btoa(`${apiUser}:${token}`)}`);
    if (options.fail?.(url, method)) return json(false, 500);
    if (url.pathname === "/api/subscribers" && method === "GET") {
      const regex = new RegExp(url.searchParams.get("search"), "i");
      const results = records.filter(s => regex.test(s.email) || regex.test(s.name));
      return json({results:options.results ?? results, total:options.total ?? results.length});
    }
    if (url.pathname === "/api/subscribers" && method === "POST") {
      if (options.concurrentCreate) { records.push(subscriber()); return json(false, 409); }
      if (body.lists.length) shared.push(body);
      records.push(subscriber(body.lists.map(id => ({id, subscription_status:body.preconfirm_subscriptions ? "confirmed" : "unconfirmed"})), {email:body.email, name:body.name, attribs:body.attribs}));
      return json(records.at(-1));
    }
    if (url.pathname === "/api/subscribers/lists" && method === "PUT") {
      for (const id of body.ids) {
        const sub = records.find(s => s.id === id);
        if (options.concurrentStatus) sub.lists.push({id:listId, subscription_status:options.concurrentStatus});
        for (const target of body.target_list_ids) {
          const existing = sub.lists.find(l => l.id === target);
          if (!existing) sub.lists.push({id:target, subscription_status:body.status || "unconfirmed"});
          else if (body.status) existing.subscription_status = body.status;
        }
      }
      return json(options.addResult ?? true);
    }
    if (url.pathname === "/api/tx" && method === "POST") {
      messages.push(body);
      return json(options.txResult ?? true);
    }
    throw new Error(`Unexpected request: ${method} ${url.pathname}`);
  });
  vi.stubGlobal("fetch", fetch);
  vi.spyOn(console, "error").mockImplementation(() => {});
  return {records, messages, shared, calls, resend, fetch};
}
