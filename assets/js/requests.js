// Start a project (start.html) and the private project page (project.html).
// Both talk to QIW's own database, the same one the QIW Hub uses, so either side sees changes at once.
// The key below is the public one: it can only call the few functions a customer needs.
(() => {
  const LOCAL = location.hostname === "localhost";
  const API = LOCAL ? "http://localhost:54399" : "https://vysxvpheoxjxaesgufkq.supabase.co";
  const KEY = "sb_publishable_V-bmhuzkxBYP58b2pbe0AQ_aWx82ej1";
  const FORMSPREE = "https://formspree.io/f/xpqejrjo"; // email alert, and the backup if the database can't be reached
  const SAVED = "qiw.project";

  const $ = (s, root = document) => root.querySelector(s);
  const el = (tag, props = {}, ...kids) => {
    const n = Object.assign(document.createElement(tag), props);
    n.append(...kids.flat().filter((k) => k !== null && k !== undefined && k !== false));
    return n;
  };
  const day = (iso) => new Date(iso.length === 10 ? `${iso}T12:00:00` : iso).toLocaleDateString("en-US", { month: "long", day: "numeric", weekday: "long" });
  const money = (n) => Number(n).toLocaleString("en-US", { style: "currency", currency: "USD" });
  const remember = (t) => { try { localStorage.setItem(SAVED, t); } catch { /* private browsing */ } };
  const recall = () => { try { return localStorage.getItem(SAVED); } catch { return null; } };

  // Calls one database function. `rule` marks a message written for the customer.
  async function call(fn, args = {}) {
    const res = await fetch(`${API}/rest/v1/rpc/${fn}`, { method: "POST", headers: { apikey: KEY, "Content-Type": "application/json" }, body: JSON.stringify(args) });
    const data = await res.json().catch(() => null);
    if (!res.ok) throw Object.assign(new Error((data && data.code === "P0001" && data.message) || "Something went wrong on our side. Please try again, or email us."), { rule: Boolean(data && data.code === "P0001") });
    return data;
  }
  const sendEmails = () => { fetch(`${API}/functions/v1/notify`, { method: "POST", body: "{}", keepalive: true }).catch(() => {}); };

  // ---------------------------------------------------------------- start.html
  const form = $("#start-form");
  if (form) {
    const status = $("#start-status");
    call("intake_status").then((s) => {
      document.querySelectorAll("[data-when]").forEach((n) => { n.hidden = n.dataset.when !== (s.open ? "open" : "waitlist"); });
      if (s.opens) document.querySelectorAll("[data-opens]").forEach((n) => { n.textContent = s.opens; });
    }).catch(() => {}); // the page already reads correctly: we are open

    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const button = $("button[type=submit]", form);
      const p = Object.fromEntries(new FormData(form));
      status.textContent = ""; button.disabled = true; button.textContent = "Sending…";
      const email = () => fetch(FORMSPREE, { method: "POST", headers: { Accept: "application/json", "Content-Type": "application/json" }, body: JSON.stringify({ ...p, _subject: "New project request (QIW website)" }), keepalive: true });
      try {
        const r = await call("submit_request", { p });
        if (!LOCAL) email().catch(() => {});
        sendEmails();
        if (r.token) { remember(r.token); location.href = `project.html#${r.token}`; return; }
        form.hidden = true; status.textContent = "We have your request.";
      } catch (err) {
        let sent = false;
        if (!err.rule && !LOCAL) sent = await email().then((x) => x.ok, () => false);
        status.className = `form__status${sent ? "" : " form__status--error"}`;
        status.textContent = sent ? "We have your request. We'll email you your private project page." : err.message;
        if (sent) form.hidden = true;
      }
      button.disabled = false; button.textContent = "Send my request";
      status.focus();
    });
  }

  // ---------------------------------------------------------------- project.html
  const page = $("#project");
  if (!page) return;
  const fromLink = location.hash.slice(1);
  const token = /^[0-9a-f]{64}$/.test(fromLink) ? fromLink : recall();
  const paid = new URLSearchParams(location.search).get("paid");
  const box = { action: $("#p-action"), steps: $("#p-steps"), log: $("#p-messages"), history: $("#p-history"), status: $("#p-status") };
  let shown = "";

  const say = (text, bad) => { box.status.className = `form__status${bad ? " form__status--error" : ""}`; box.status.textContent = text; };
  const act = async (button, fn) => {
    const label = button.textContent;
    button.disabled = true; button.textContent = "One moment…"; say("");
    try { const v = await fn(); if (v) { draw(v); sendEmails(); } return true; }
    catch (e) { say(e.message, true); return false; }
    finally { button.disabled = false; button.textContent = label; }
  };
  const btn = (text, fn, kind = "primary") => { const b = el("button", { type: "button", className: `btn btn--${kind}`, textContent: text }); b.onclick = () => fn(b); return b; };
  const linkBtn = (text, href, kind = "primary") => el("a", { className: `btn btn--${kind}`, textContent: text, href, target: "_blank", rel: "noopener noreferrer" });
  const p = (text, className = "") => el("p", { textContent: text, className });
  const h = (text) => el("h2", { textContent: text });
  const area = (label, id) => el("div", { className: "form__field" }, el("label", { htmlFor: id, textContent: label }), el("textarea", { id, rows: 4, maxLength: 3000 }));

  const STEPS = ["Request", "Prototype", "Your review", "Quote", "Build", "Live"];
  const AT = { Waitlist: 0, New: 1, "Need details": 0, "Building prototype": 1, "Prototype ready": 2, "Changes requested": 2, Approved: 3, "Quote sent": 3, "In production": 4, "Ready to launch": 4, Launched: 6, Closed: -1 };

  function pay(v) {
    const d = v.due_now;
    if (!d) return [];
    const amount = money(d.cents / 100);
    if (!v.can_pay) return [p(`Due now: ${amount}. We'll write to you with how to pay.`, "p-lead")];
    return [
      p(`Due now: ${amount}${d.kind === "monthly" ? ` a month, for at least ${d.min_months} months` : ""}.`, "p-lead"),
      btn(`Pay ${amount}`, (b) => act(b, async () => {
        const res = await fetch(`${API}/functions/v1/create-checkout`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token }) });
        const out = await res.json().catch(() => ({}));
        if (!out.url) throw new Error(out.error || "The payment page didn't open. Please try again.");
        location.href = out.url;
      })),
      p("You pay on Stripe's secure page. We never see your card or bank details.", "form__note"),
    ];
  }

  function changesForm() {
    const field = area("What should we change?", "p-changes");
    return el("div", { className: "p-inline" }, field, btn("Send my changes", (b) => {
      const text = $("textarea", field).value.trim();
      if (!text) return say("Write what you'd like changed first.", true);
      return act(b, () => call("portal_message", { p_token: token, p_body: text, p_kind: "changes" }));
    }, "ghost"));
  }

  // The brief: one saved form, asked by the database for the kind of project they chose.
  const answers = () => {
    const out = {};
    for (const f of box.action.querySelectorAll("[data-q]")) {
      const id = f.dataset.q;
      if (f.dataset.kind === "many" || f.dataset.kind === "one") out[id] = [...f.querySelectorAll("input:checked")].map((i) => i.value).join(", ");
      else out[id] = $("textarea, input", f).value.trim();
    }
    return out;
  };
  let saveTimer = null;
  const saveSoon = () => {
    clearTimeout(saveTimer);
    const note = $("#p-saved"); if (note) note.textContent = "Saving…";
    saveTimer = setTimeout(() => call("portal_brief", { p_token: token, p_answers: answers(), p_done: false })
      .then((v) => { shown = JSON.stringify(v); if (note) note.textContent = "Saved. You can stop and come back."; })
      .catch((e) => { if (note) note.textContent = e.rule ? e.message : "Not saved yet. Check your connection."; }), 900);
  };

  function question(q, value) {
    const label = q.label;
    let node;
    if (q.kind === "one" || q.kind === "many") {
      const picked = String(value || "").split(", ");
      node = el("fieldset", { className: "form__choices" }, el("legend", { textContent: label }), q.hint && p(q.hint, "form__note"),
        el("div", { className: "p-chips" }, q.options.map((o) => el("label", { className: "p-chip" }, el("input", { type: q.kind === "one" ? "radio" : "checkbox", name: `q-${q.id}`, value: o, checked: picked.includes(o) }), el("span", { textContent: o })))));
    } else {
      const input = el(q.kind === "long" ? "textarea" : "input", { id: `q-${q.id}`, maxLength: 2000, value: value || "" });
      if (q.kind === "long") input.rows = 3; else input.type = "text";
      const hint = q.hint && el("p", { id: `q-${q.id}-hint`, className: "form__note", textContent: q.hint });
      if (hint) input.setAttribute("aria-describedby", hint.id);
      node = el("div", { className: "form__field" }, el("label", { htmlFor: input.id, textContent: label }), hint, input);
    }
    node.dataset.q = q.id; node.dataset.kind = q.kind;
    return node;
  }

  function files(v) {
    if (!v.upload_key) return [];
    const list = el("ul", { className: "p-files" }, v.files.map((f) => el("li", { textContent: f })));
    const input = el("input", { id: "p-file", type: "file", multiple: true, accept: "image/png,image/jpeg,image/webp,image/heic,application/pdf" });
    const note = p("Pictures or PDFs, up to 10 MB each.", "form__note");
    input.onchange = async () => {
      for (const f of input.files) {
        if (f.size > 10485760) { note.textContent = `${f.name} is over 10 MB. Paste a link to it instead.`; continue; }
        note.textContent = `Adding ${f.name}…`;
        const name = `${Date.now()}-${f.name.normalize("NFKD").replace(/[^A-Za-z0-9._-]+/g, "-").slice(-80)}`;
        const res = await fetch(`${API}/storage/v1/object/request-files/${v.upload_key}/${name}`, { method: "POST", headers: { apikey: KEY, "Content-Type": f.type }, body: f }).catch(() => null);
        if (res && res.ok) { list.append(el("li", { textContent: f.name })); note.textContent = "Added."; } else { note.textContent = `${f.name} didn't upload. Try again, or paste a link to it.`; }
      }
      input.value = "";
    };
    return [el("div", { className: "form__field" }, el("label", { htmlFor: "p-file", textContent: "Add your logo, photos or documents (optional)" }), input, note, list)];
  }

  function brief(v) {
    const form = el("form", { className: "form p-brief", noValidate: true },
      el("h3", { textContent: "The essentials" }), v.questions.filter((q) => q.required).map((q) => question(q, v.brief[q.id])),
      el("h3", { textContent: "Helpful extras" }), p("Skip anything that doesn't fit.", "form__note"),
      v.questions.filter((q) => !q.required).map((q) => question(q, v.brief[q.id])), files(v),
      p("Please don't send passwords, card numbers or customer records.", "form__note"),
      el("div", { className: "p-row" }, el("button", { type: "submit", className: "btn btn--primary", textContent: v.brief_done ? "Save my answers" : "Submit my answers" }), el("span", { id: "p-saved", className: "form__note", role: "status" })));
    form.addEventListener("input", (e) => { if (e.target.type !== "file") saveSoon(); });
    form.addEventListener("submit", async (e) => {
      e.preventDefault(); clearTimeout(saveTimer);
      const now = answers(); const first = v.questions.find((q) => q.required && !now[q.id]);
      if (first) { say(`Please answer this one first: ${first.label}`, true); const at = $(`[data-q="${first.id}"]`); at.scrollIntoView({ block: "center" }); $("input, textarea", at).focus({ preventScroll: true }); return; }
      shown = "";
      if (await act($("button[type=submit]", form), () => call("portal_brief", { p_token: token, p_answers: answers(), p_done: true }))) { say("Thank you. We have your answers."); requestAnimationFrame(() => box.steps.scrollIntoView({ block: "center", behavior: "instant" })); }
    });
    return form;
  }

  function option(v, key, title, price, detail) {
    return el("div", { className: "p-option" }, el("h3", { textContent: title }), p(price, "p-price"), p(detail),
      v.quote.status === "Sent" && btn("Choose this option", (b) => act(b, () => call("portal_choose", { p_token: token, p_quote: v.quote.id, p_option: key }))));
  }

  const later = (v) => el("details", { className: "p-later" }, el("summary", { textContent: "Change my answers" }), brief(v));

  function action(v) {
    const range = v.due_date ? `It will be ready between ${day(v.target_date)} and ${day(v.due_date)}.` : "";
    switch (v.stage) {
      case "Waitlist": return [h("You're on the list."), p(`We start new projects in ${v.opens}. We'll write to you when it's your turn, and your free first prototype follows within 3 to 5 business days.`), ...(v.brief_done ? [p("We have your answers, so we can start right away when it's your turn."), later(v)] : [p("Want a head start? Tell us about your business now. It takes about five minutes."), brief(v)])];
      case "New": return [h("We're working on your prototype."), p(range, "p-lead"), p("It's free, and nothing is charged until you approve it and choose a quote."), v.questions && later(v)];
      case "Building prototype": return [h("We're working on your prototype."), p(range, "p-lead"), p("It's free, and nothing is charged until you approve it and choose a quote.")];
      case "Need details": {
        if (!v.details_needed) return [h("Tell us about your business."), p("This is what we build your first prototype from. It takes about five minutes, and it saves as you go.", "p-lead"), p("Your 3 to 5 business days start when you finish."), brief(v)];
        const field = area("Your answer", "p-answer");
        return [h("We need one thing from you."), p(v.details_needed || "Tell us a little more about your project.", "p-lead p-pre"), field,
          btn("Send", (b) => { const t = $("textarea", field).value.trim(); return t ? act(b, () => call("portal_message", { p_token: token, p_body: t, p_kind: "comment" })) : say("Write your answer first.", true); }),
          p("Your 3 to 5 business days start when we have this.", "form__note")];
      }
      case "Prototype ready": {
        const ask = el("div", { className: "p-row" }, btn("Approve this prototype", () => { ask.replaceChildren(p("Is it right? Next we write your quote. Nothing is charged yet."), btn("Yes, approve it", (b) => act(b, () => call("portal_approve", { p_token: token }))), btn("Not yet", () => { shown = ""; refresh(); }, "ghost")); }));
        return [h("Your prototype is ready."), p("Try it, on your phone too. Ask for as many changes as you need."), el("div", { className: "p-row" }, linkBtn("Open the prototype", v.prototype_url)), changesForm(), ask];
      }
      case "Changes requested": return [h("We have your changes."), p("We'll post a new version here."), el("div", { className: "p-row" }, linkBtn("Open the current version", v.prototype_url, "ghost"))];
      case "Approved": return [h("Approved. Your quote is next."), p("We're writing a quote for exactly what you approved.")];
      case "Quote sent": {
        const q = v.quote;
        if (!q) return [h("We're updating your quote."), p("The new one will be here soon.")];
        if (q.status === "Accepted") return [h("Thank you. One step left."), ...pay(v), ...(v.due_now ? [] : [p("Your payment is being confirmed. Bank payments can take a few business days.")])];
        return [h("Your quote is ready."), el("h3", { textContent: "What's included" }), p(q.scope, "p-pre"), el("h3", { textContent: "Choose how to pay" }), el("div", { className: "p-options" },
          q.total !== null && option(v, "split", "In two parts", money(q.total), `${money(Math.ceil(q.total * 50) / 100)} now and the rest when it's ready to launch.`),
          q.monthly !== null && option(v, "monthly", "Monthly", `${money(q.monthly)} a month`, `For at least ${q.min_months} months.`)),
          p("Questions about the quote? Write to us below before you choose.", "form__note")];
      }
      case "In production": return [h("We're building the finished version."), p("We'll tell you here when it's ready to launch."), ...pay(v)];
      case "Ready to launch": return [h("It's ready to launch."), ...(v.due_now ? pay(v) : [p("Nothing left for you to do. We're putting it live.")])];
      case "Launched": return [h("Your project is live."), v.live_url && el("div", { className: "p-row" }, linkBtn("Open your project", v.live_url)), ...(v.due_now ? pay(v) : [p("Need something changed? Write to us below.")])];
      default: return [h("This request is closed."), p("Want to pick it up again? Email us and we'll reopen it.")];
    }
  }

  function draw(v) {
    const next = JSON.stringify(v);
    if (next === shown) return;
    const typed = Object.fromEntries([...box.action.querySelectorAll("textarea:not([id^=q-])")].map((t) => [t.id, t.value]));
    shown = next;
    $("#p-title").textContent = v.business || v.name;
    $("#p-sub").textContent = [v.service === "Not sure yet" ? "New project" : v.service, `sent ${day(v.sent_on)}`].join(", ") + (v.test ? " (test)" : "");
    const at = AT[v.stage] ?? 0;
    box.steps.replaceChildren(...STEPS.map((name, i) => { const li = el("li", { textContent: name, className: i < at ? "is-done" : i === at ? "is-now" : "" }); if (i === at) li.setAttribute("aria-current", "step"); return li; }));
    box.steps.hidden = at < 0;
    box.action.replaceChildren(...action(v).filter(Boolean));
    for (const [id, value] of Object.entries(typed)) { const t = document.getElementById(id); if (t) t.value = value; }
    box.log.replaceChildren(...[{ from: "You", body: v.message, at: v.sent_on }, ...v.messages].map((m) => el("li", { className: m.from === "You" ? "p-msg p-msg--you" : "p-msg" }, p(`${m.from}, ${day(m.at)}`, "p-meta"), p(m.body || "", "p-pre"))));
    const rows = [
      ...v.payments.map((x) => `${x.label || "Payment"}: ${money(x.amount)}, ${{ Paid: "paid", Pending: "being confirmed", Failed: "didn't go through", Refunded: "refunded" }[x.status] || x.status}`),
    ];
    box.history.replaceChildren(...(rows.length ? [h("Payments"), el("ul", {}, rows.map((t) => el("li", { textContent: t })))] : []),
      ...(v.reports.length ? [h("Monthly reports"), ...v.reports.map((r) => el("article", { className: "p-report" }, el("h3", { textContent: new Date(`${r.month}-15T12:00:00`).toLocaleDateString("en-US", { month: "long", year: "numeric" }) }),
        (r.visits !== null || r.enquiries !== null) && p([r.visits !== null && `${r.visits} visits`, r.enquiries !== null && `${r.enquiries} calls, messages or bookings`].filter(Boolean).join(", ")), r.changed && p(`What we changed: ${r.changed}`, "p-pre"), r.next && p(`What's next: ${r.next}`, "p-pre")))] : []));
    $("#p-write").hidden = v.stage === "Closed" || v.stage === "Need details";
    $("#p-loading").hidden = true; $("#p-body").hidden = false;
  }

  function missing(text) {
    $("#p-loading").hidden = true; $("#p-missing").hidden = false; $("#p-missing-text").textContent = text;
  }
  const refresh = () => call("portal_view", { p_token: token }).then((v) => { draw(v); return v; });

  if (!token) return missing("Open the private link we sent you. It has your project in it.");
  if (fromLink) remember(token);
  refresh().then(async (first) => {
    if (paid === "0") say("No payment was made. You can pay whenever you're ready.");
    if (paid !== "1") return;
    // The bank tells our database, usually within seconds. Wait for it rather than guess.
    const done = (v) => !v.due_now && v.payments.length > 0;
    let v = first;
    if (!done(v)) say("Thank you. We're confirming your payment…");
    for (let i = 0; i < 10 && !done(v); i++) { await new Promise((r) => setTimeout(r, 3000)); v = await refresh().catch(() => v); }
    const last = v.payments[v.payments.length - 1];
    say(done(v) && last.status === "Paid" ? "Thank you. Your payment is in." : "Your payment is being confirmed. Bank payments can take a few business days. This page updates on its own.");
    sendEmails();
  }).catch((e) => missing(e.rule ? "This link doesn't open a project. Check that you copied all of it, or email us for a new one." : e.message))
    .finally(() => { if (location.search || !fromLink) history.replaceState(null, "", `${location.pathname}#${token}`); });

  setInterval(() => { if (!document.hidden && shown && !box.action.contains(document.activeElement)) refresh().catch(() => {}); }, 30000);
  window.addEventListener("hashchange", () => location.reload());
  $("#p-write").addEventListener("submit", async (e) => {
    e.preventDefault();
    const t = $("#p-message"); const text = t.value.trim();
    if (!text) return say("Write a message first.", true);
    if (await act($("button", e.target), () => call("portal_message", { p_token: token, p_body: text, p_kind: "comment" }))) { t.value = ""; say("Sent."); }
  });
  $("#p-copy").addEventListener("click", () => navigator.clipboard.writeText(`${location.origin}${location.pathname}#${token}`).then(() => say("Link copied. Keep it private."), () => say("Copying was blocked. Copy the address at the top of your browser instead.", true)));
})();
