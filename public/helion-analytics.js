/* Helion's common PostHog browser events. This file is shared by all product sites. */
(() => {
  const { product, surface, projectToken } = document.currentScript?.dataset ?? {};
  if (!/^phc_[A-Za-z0-9_-]+$/.test(projectToken ?? "") || window.helionAnalytics) return;

  const root = ["vidlash.si", "gateleaf.org", "siftwake.org", "sealbyte.org", "helion.agency"]
    .find((domain) => location.hostname === domain || location.hostname.endsWith("." + domain));
  const cookieScope = "; Path=/; SameSite=Lax" + (root ? "; Domain=" + root : "") +
    (location.protocol === "https:" ? "; Secure" : "");
  const read = (key) => document.cookie.split(/; */).find((item) => item.startsWith(key + "="))?.slice(key.length + 1);
  const write = (key, value, seconds) => { document.cookie = key + "=" + value + "; Max-Age=" + seconds + cookieScope; };
  const visitorCookie = "helion_analytics_id";
  const sessionCookie = "helion_analytics_session";
  const preference = new URLSearchParams(location.search).get("analytics");
  if (preference === "off") {
    write("helion_analytics_optout", "1", 31_536_000);
    write(visitorCookie, "", 0);
    write(sessionCookie, "", 0);
  }
  if (preference === "on") write("helion_analytics_optout", "", 0);
  if (read("helion_analytics_optout") || navigator.globalPrivacyControl || navigator.doNotTrack === "1") return;
  if (!crypto.randomUUID) return;

  const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
  const persisted = read(visitorCookie);
  const visitor = uuid.test(persisted ?? "") ? persisted : crypto.randomUUID();
  // Share the anonymous visitor ID only between a product's own custom subdomains.
  if (!persisted || persisted !== visitor) write(visitorCookie, visitor, 7_776_000);

  const pages = new Set([
    "/", "/account", "/billing", "/billing/start", "/billing/return", "/company", "/error",
    "/forgot-password", "/login", "/pricing", "/privacy", "/privacy-policy", "/refunds",
    "/reset-password", "/signup", "/studio", "/terms", "/terms-of-service",
    "/guides/make-an-educational-short", "/guides/japan-visa-itinerary-example",
    "/guides/security-audit-scope-checklist", "/guides", "/contact",
  ]);
  const tabs = new Set([
    "brief", "watchlist", "report", "evidence", "decisions", "sources", "settings", "pricing",
    "new", "history", "verify", "plans", "onboarding", "review", "invite", "welcome", "reassess",
  ]);
  const events = new Set([
    "$pageview", "app entry clicked", "pricing viewed", "offer selected", "checkout attempted",
    "checkout opened", "checkout blocked", "checkout sign in required", "checkout returned",
    "video creation clicked", "trip planning clicked", "research setup clicked", "review run clicked",
    "audit inquiry submitted", "workspace access requested",
  ]);
  const checkoutCodes = new Set([
    "checkout_unavailable", "checkout_under_review", "checkout_pending", "checkout_failed",
    "gateway_unavailable", "active_plan_required", "already_subscribed", "other_checkout",
    "billing_error", "billing_unavailable", "network_error",
  ]);
  const offer = (value) => typeof value === "string" ?
    value.match(/(?:^|-)(starter|business|enterprise)$/)?.[1] ??
      (/^credit-(100|500|1000)$/.test(value) ? value : undefined) : undefined;
  function pathname() {
    const path = location.pathname.replace(/\/$/, "") || "/";
    if (pages.has(path)) return path;
    if (path.startsWith("/guides/")) return "/guides/article";
    if (path.startsWith("/auth/")) return "/auth/callback";
    if (path.startsWith("/p/")) return "/p/shared";
    return "/other";
  }
  function tab() {
    if (surface !== "app") return undefined;
    const key = location.hash.slice(1).split(/[/?]/, 1)[0];
    return tabs.has(key) ? key : undefined;
  }
  function capture(event, data = {}) {
    if (!events.has(event)) return;
    const path = pathname();
    const storedSession = read(sessionCookie);
    const session = uuid.test(storedSession ?? "") ? storedSession : crypto.randomUUID();
    write(sessionCookie, session, 1800);
    const referrer = document.referrer ? new URL(document.referrer).origin : undefined;
    const plan = offer(data.offer);
    const properties = {
      product, surface, $pathname: path, $host: location.host, $current_url: location.origin + path,
      $session_id: session, $process_person_profile: false, $geoip_disable: true,
      $referrer: referrer, view: tab(),
      ...(plan ? { offer: plan, purchase_type: plan.startsWith("credit-") ? "credits" : "subscription" } : {}),
      ...(checkoutCodes.has(data.reason) ? { reason: data.reason } : {}),
      ...(["dodo", "razorpay", "cashfree"].includes(data.gateway) ? { gateway: data.gateway } : {}),
    };
    void fetch("https://us.i.posthog.com/i/v0/e/", {
      method: "POST", mode: "no-cors", credentials: "omit", keepalive: true,
      headers: { "Content-Type": "text/plain;charset=UTF-8" }, referrerPolicy: "no-referrer",
      body: JSON.stringify({ api_key: projectToken, distinct_id: visitor, event, properties }),
    }).catch(() => {});
  }
  window.helionAnalytics = capture;

  // Track client router transitions and workspace tabs, with query strings and private IDs removed.
  let lastView;
  function view() {
    const key = pathname() + ":" + (tab() ?? "");
    if (key === lastView) return;
    lastView = key;
    capture("$pageview");
    if (["/billing", "/pricing"].includes(pathname()) || ["pricing", "plans"].includes(tab()))
      capture("pricing viewed");
    if (pathname() === "/billing/return") capture("checkout returned");
  }
  for (const method of ["pushState", "replaceState"]) {
    const previous = history[method];
    history[method] = function (...args) {
      const result = previous.apply(this, args);
      queueMicrotask(view);
      return result;
    };
  }
  window.addEventListener("popstate", view);
  window.addEventListener("hashchange", view);
  view();

  if (surface === "landing" && "IntersectionObserver" in window) {
    const pricing = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        capture("pricing viewed");
        pricing.unobserve(entry.target);
      }
    }, { rootMargin: "0px 0px -25% 0px" });
    const observePricing = () =>
      document.querySelectorAll("#pricing, #service-pricing").forEach((section) => pricing.observe(section));
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", observePricing, { once: true });
    else observePricing();
  }

  document.addEventListener("click", (event) => {
    if (!(event.target instanceof Element)) return;
    const action = event.target.closest("[data-analytics-event]")?.getAttribute("data-analytics-event");
    if (action) capture(action);
    const link = event.target.closest("a[href]");
    if (!link || surface !== "landing") return;
    const url = new URL(link.href);
    if (url.pathname === "/billing/start" && offer(url.searchParams.get("plan"))) {
      capture("offer selected", { offer: url.searchParams.get("plan") });
    } else if (["app.vidlash.si", "app.gateleaf.org", "app.siftwake.org", "sealbyte-app.vercel.app"]
      .includes(url.hostname) && url.pathname !== "/api/work") {
      capture("app entry clicked");
    }
  }, { capture: true });
  window.addEventListener("helion:analytics", (event) => {
    if (event.detail) capture(event.detail.event, event.detail);
  });
})();
