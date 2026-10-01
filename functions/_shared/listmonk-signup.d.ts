export function readForm(request: Request, maxBytes?: number): Promise<{ form?: URLSearchParams; error?: Response }>;
export function formEmail(form: URLSearchParams): string;
export function redirect(path: string): Response;
export function reply(text: string, status: number): Response;
export function signup(email: string, cfg: Record<string, unknown>): Promise<"ok" | "pending" | "unsubscribed">;
