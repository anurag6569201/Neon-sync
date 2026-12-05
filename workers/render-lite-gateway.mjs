/** Keep the personal Render service on the chosen hostname without a paid domain slot. */
export default {
  async fetch(request, env) {
    const incoming = new URL(request.url);
    if (incoming.hostname !== "sync.prcheck.dev") {
      return new Response("Not found", { status: 404 });
    }

    let origin;
    try {
      origin = new URL(env.RENDER_ORIGIN);
    } catch {
      return new Response("Origin unavailable", { status: 503 });
    }
    if (origin.protocol !== "https:" || !origin.hostname.endsWith(".onrender.com") ||
        origin.username || origin.password || origin.port || origin.pathname !== "/" ||
        origin.search || origin.hash) {
      return new Response("Origin unavailable", { status: 503 });
    }

    const target = new URL(incoming.pathname + incoming.search, origin);
    const upstream = new Request(target, request);
    let response;
    try {
      response = await fetch(upstream, { redirect: "manual", cache: "no-store" });
    } catch {
      return new Response("Service unavailable", { status: 502 });
    }

    const headers = new Headers(response.headers);
    headers.set("Cache-Control", "no-store");
    const location = headers.get("Location");
    if (location) {
      const redirected = new URL(location, origin);
      if (redirected.origin === origin.origin) {
        redirected.protocol = incoming.protocol;
        redirected.host = incoming.host;
        headers.set("Location", redirected.href);
      }
    }
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
  },
};
