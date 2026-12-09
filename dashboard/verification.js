/* Jaini Dashboard: Verification page (brand verification pipeline).
 *
 * Evidence over statistics. An ambiguous ingredient stays "Uncertain" until the
 * brand confirms in writing, or an admin checks a documentary source. This page
 * drives /v1/admin/verification/*: queue, draft editor (approve / export / mark
 * sent), reply recorder, evidence review. Nothing here sends email: export the
 * approved drafts and send them from your own mailbox.
 */
(function () {
  "use strict";

  const API_BASE = window.location.hostname === "localhost"
    ? "http://localhost:8000"
    : window.location.origin.includes("railway.app")
      ? window.location.origin
      : "https://web-production-31034.up.railway.app";
  const V = `${API_BASE}/v1/admin/verification`;
  const PAGE = 50;
  let offset = 0;
  let current = null;   // request detail currently in the modal

  function key() { return sessionStorage.getItem("JAINI_ADMIN_KEY") || ""; }

  async function api(path, options = {}) {
    const headers = { ...(options.headers || {}) };
    if (options.body && !headers["Content-Type"]) headers["Content-Type"] = "application/json";
    if (key()) headers["X-Admin-Key"] = key();
    const resp = await fetch(path.startsWith("http") ? path : `${V}${path}`, { ...options, headers });
    return resp;
  }

  async function json(path, options) {
    const resp = await api(path, options);
    let data = {};
    try { data = await resp.json(); } catch (e) { /* non-JSON */ }
    if (!resp.ok) throw new Error(data.message || data.detail || `HTTP ${resp.status}`);
    return data;
  }

  function esc(s) {
    const d = document.createElement("div");
    d.textContent = s == null ? "" : String(s);
    return d.innerHTML.replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }

  function $(id) { return document.getElementById(id); }

  function msg(text, isError) {
    const el = $("verifMsg");
    if (!el) return;
    el.textContent = text || "";
    el.style.color = isError ? "#b91c1c" : "";
  }

  // ── Summary + queue ───────────────────────────────────────────────────────
  async function loadSummary() {
    try {
      const s = await json("/summary");
      const counts = s.requests_by_status || {};
      const order = ["queued", "drafted", "approved", "sent", "answered", "resolved", "no_reply", "expired"];
      $("verifChips").innerHTML = order.map(k =>
        `<span class="verif-chip"><b>${counts[k] || 0}</b> ${k.replace("_", " ")}</span>`).join("") +
        `<span class="verif-chip verif-chip-hot"><b>${s.evidence_pending || 0}</b> evidence to review</span>` +
        `<span class="verif-chip">server send: ${s.send && s.send.enabled ? "ON" : "off (export)"}</span>`;
      const badge = $("verifBadge");
      if (badge) {
        badge.textContent = s.evidence_pending || "";
        badge.style.display = s.evidence_pending ? "inline-block" : "none";
      }
    } catch (e) { $("verifChips").textContent = `Could not load summary: ${e.message}`; }
  }

  async function loadQueue(append) {
    if (!append) offset = 0;
    const params = new URLSearchParams({ status: $("verifStatus").value, brand: $("verifBrand").value.trim(),
                                         limit: PAGE, offset });
    const tbody = document.querySelector("#verifTable tbody");
    try {
      const data = await json(`/requests?${params}`);
      const rows = data.items.map(r => `
        <tr>
          <td>${r.id}</td>
          <td>${Number(r.priority || 0).toFixed(1)}</td>
          <td><strong>${esc(r.brand)}</strong><div class="muted-text">${esc(r.brand_key)}</div></td>
          <td>${esc(r.ingredient)}</td>
          <td>${r.product_count}</td>
          <td>${Number(r.scan_demand || 0)}</td>
          <td><span class="status-badge ${esc(r.status)}">${esc(r.status)}</span></td>
          <td>${r.contact_email ? esc(r.contact_email) : (r.contact_form_url ? '<span class="muted-text">form</span>' : '<span class="muted-text">none</span>')}</td>
          <td><button class="btn-view" data-open="${r.id}">Open</button></td>
        </tr>`).join("");
      if (append) tbody.insertAdjacentHTML("beforeend", rows);
      else tbody.innerHTML = rows || '<tr><td colspan="9" style="text-align:center;color:#94a3b8;padding:24px;">Nothing here. Build the queue with scripts/build_verification_queue.py.</td></tr>';
      $("verifMore").style.display = data.items.length === PAGE ? "inline-block" : "none";
      offset += data.items.length;
    } catch (e) {
      tbody.innerHTML = `<tr><td colspan="9" style="color:#b91c1c;padding:16px;">${esc(e.message)}</td></tr>`;
    }
  }

  // ── Evidence review ─────────────────────────────────────────────────────────
  function sourceCell(ev) {
    const src = ev.source_url || "";
    if (src.startsWith("photo_submission:")) {
      return `<button class="btn-view" data-photo="${esc(src.split(":")[1])}">View photo</button>`;
    }
    if (/^https?:\/\//.test(src)) return `<a href="${esc(src)}" target="_blank" rel="noopener noreferrer">link</a>`;
    return esc(src);
  }

  async function loadEvidence() {
    const tbody = document.querySelector("#verifEvidenceTable tbody");
    try {
      const data = await json("/evidence?pending=true&limit=200");
      tbody.innerHTML = data.items.map(ev => `
        <tr>
          <td>${ev.id}${ev.request_id ? `<div class="muted-text">req ${ev.request_id}</div>` : ""}</td>
          <td>${esc(ev.evidence_type)}</td>
          <td>${esc(ev.brand || "")}${ev.barcode ? `<div class="muted-text">${esc(ev.barcode)}</div>` : ""}</td>
          <td>${esc(ev.canonical_id || ev.certification || "")}</td>
          <td>${esc(ev.claimed_source || "")}</td>
          <td class="verif-excerpt">${esc((ev.excerpt || "").slice(0, 300))}</td>
          <td>${sourceCell(ev)}</td>
          <td>
            <button class="btn-edit" data-accept="${ev.id}">Accept</button>
            <button class="btn-danger" data-reject="${ev.id}">Reject</button>
          </td>
        </tr>`).join("") || '<tr><td colspan="8" style="text-align:center;color:#94a3b8;padding:24px;">No evidence waiting.</td></tr>';
    } catch (e) {
      tbody.innerHTML = `<tr><td colspan="8" style="color:#b91c1c;padding:16px;">${esc(e.message)}</td></tr>`;
    }
  }

  async function acceptEvidence(id) {
    const concerns = prompt(
      "Accept evidence #" + id + ".\n\nWhich concerns does it answer? (comma-separated: source, root, culture)\n" +
      "Leave as is to keep what was recorded. A safe source is only written when every concern of the ingredient is answered.",
      "");
    if (concerns === null) return;
    const body = { note: "accepted from dashboard" };
    if (concerns.trim()) body.concerns_confirmed = concerns.split(",").map(s => s.trim()).filter(Boolean);
    try {
      const out = await json(`/evidence/${id}/accept`, { method: "POST", body: JSON.stringify(body) });
      alert(`Accepted. Overrides written: ${out.overrides_written}, certifications: ${out.certifications_written}, ` +
            `barcodes queued for recompute: ${out.recompute_enqueued}.\n\n${out.next}`);
    } catch (e) { alert(`Not accepted: ${e.message}`); }
    refreshAll();
    if (current) openRequest(current.request.id);
  }

  async function rejectEvidence(id) {
    const note = prompt("Reject evidence #" + id + ". Reason (internal):", "");
    if (note === null) return;
    try { await json(`/evidence/${id}/reject`, { method: "POST", body: JSON.stringify({ note }) }); }
    catch (e) { alert(e.message); }
    refreshAll();
    if (current) openRequest(current.request.id);
  }

  async function viewPhoto(id) {
    try {
      const resp = await api(`${API_BASE}/v1/dashboard/photos/${encodeURIComponent(id)}`);
      const p = await resp.json();
      if (!resp.ok || !p.photo_b64) throw new Error("photo not available");
      $("verifPhotoImg").src = `data:image/jpeg;base64,${p.photo_b64}`;
      $("verifPhotoModal").style.display = "flex";
    } catch (e) { alert(e.message); }
  }

  // ── Request detail ───────────────────────────────────────────────────────────
  async function openRequest(id) {
    msg("");
    try { current = await json(`/requests/${id}`); }
    catch (e) { alert(e.message); return; }
    const r = current.request;
    $("verifHeader").innerHTML = `
      <h3>${esc(r.brand)} &middot; ${esc(r.ingredient)} <span class="status-badge ${esc(r.status)}">${esc(r.status)}</span></h3>
      <div class="muted-text">Request #${r.id} &middot; priority ${Number(r.priority).toFixed(1)} &middot;
        concerns: ${esc((r.concern_families || []).join(", "))} &middot;
        contact: ${r.contact_email ? esc(r.contact_email) : (r.contact_form_url ? `<a href="${esc(r.contact_form_url)}" target="_blank" rel="noopener noreferrer">contact form</a>` : "none on file")}
        ${r.ingredient_faq_url ? ` &middot; <a href="${esc(r.ingredient_faq_url)}" target="_blank" rel="noopener noreferrer">ingredient FAQ</a>` : ""}</div>`;
    $("verifQuestions").innerHTML = (r.questions || []).map(q => `<li>${esc(q)}</li>`).join("");
    $("verifProductCount").textContent = r.product_count;
    const byBc = {};
    (current.products || []).forEach(p => { byBc[p.barcode] = p; });
    $("verifProducts").innerHTML = (r.barcodes || []).map(b => {
      const p = byBc[b.barcode] || {};
      return `<tr><td>${esc(b.barcode)}</td><td>${esc(b.product_name)}</td><td>${esc(p.status || "")}</td></tr>`;
    }).join("");
    $("verifGroup").innerHTML = (current.brand_group || []).map(g =>
      `<li>#${g.id} ${esc(g.ingredient)} (${g.product_count} products) <span class="status-badge ${esc(g.status)}">${esc(g.status)}</span></li>`).join("");
    $("verifSubject").value = r.draft_subject || "";
    $("verifBody").value = r.draft_body || "";
    $("verifDraftState").textContent = r.status === "approved"
      ? `approved by ${r.approved_by || "?"}` : (r.draft_body ? "not approved yet" : "no draft yet");
    const mailto = $("verifMailto");
    if (r.status === "approved" && r.contact_email) {
      const fill = s => s.replace("{{REPLY_TO}}", $("verifReplyTo").value || "{{REPLY_TO}}")
                         .replace("{{SENDER_NAME}}", $("verifSender").value || "{{SENDER_NAME}}");
      mailto.href = `mailto:${encodeURIComponent(r.contact_email)}?subject=${encodeURIComponent(fill(r.draft_subject))}&body=${encodeURIComponent(fill(r.draft_body))}`;
      mailto.style.display = "inline-block";
    } else { mailto.style.display = "none"; }
    $("verifRequestEvidence").innerHTML = (current.evidence || []).map(ev =>
      `<li>#${ev.id} ${esc(ev.evidence_type)} &middot; ${esc(ev.claimed_source || "")} &middot;
        ${ev.accepted === null ? `<b>pending</b> <button class="btn-edit" data-accept="${ev.id}">Accept</button>
        <button class="btn-danger" data-reject="${ev.id}">Reject</button>` : (ev.accepted ? "accepted" : "rejected")}
        <div class="muted-text">${esc((ev.excerpt || "").slice(0, 200))}</div></li>`).join("") || "<li class='muted-text'>none yet</li>";
    $("verifModal").style.display = "flex";
  }

  async function action(fn, okText) {
    try { const out = await fn(); msg(okText); await openRequest(current.request.id); refreshAll(); return out; }
    catch (e) { msg(e.message, true); }
  }

  // ── Downloads ───────────────────────────────────────────────────────────────
  async function exportDrafts(format) {
    const params = new URLSearchParams({ format, reply_to: $("verifReplyTo").value.trim(),
                                         sender_name: $("verifSender").value.trim() });
    const resp = await api(`/export?${params}`);
    if (!resp.ok) {
      let m = `HTTP ${resp.status}`;
      try { m = (await resp.json()).message || m; } catch (e) {}
      alert(m); return;
    }
    const blob = await resp.blob();
    const cd = resp.headers.get("Content-Disposition") || "";
    const name = (cd.match(/filename="([^"]+)"/) || [])[1] || `verification_drafts.${format === "eml" ? "zip" : format}`;
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    alert("Exported. After you send them, open each request and click Mark sent.");
  }

  function refreshAll() { loadSummary(); loadQueue(false); loadEvidence(); }

  // ── Wiring ───────────────────────────────────────────────────────────────────
  document.querySelector('.nav-link[data-tab="verification"]')?.addEventListener("click", refreshAll);
  $("verifRefresh")?.addEventListener("click", refreshAll);
  $("verifStatus")?.addEventListener("change", () => loadQueue(false));
  $("verifBrand")?.addEventListener("keydown", e => { if (e.key === "Enter") loadQueue(false); });
  $("verifMore")?.addEventListener("click", () => loadQueue(true));
  $("verifExportCsv")?.addEventListener("click", () => exportDrafts("csv"));
  $("verifExportEml")?.addEventListener("click", () => exportDrafts("eml"));
  $("verifSweep")?.addEventListener("click", async () => {
    try {
      const out = await json("/expiry-sweep", { method: "POST", body: JSON.stringify({ dry_run: true }) });
      const el = $("verifSweepOut");
      el.textContent = "Expiry sweep (dry run, nothing changed):\n" + JSON.stringify(out, null, 2);
      el.style.display = "block";
    } catch (e) { alert(e.message); }
  });
  $("verifClose")?.addEventListener("click", () => { $("verifModal").style.display = "none"; current = null; });
  $("verifPhotoClose")?.addEventListener("click", () => { $("verifPhotoModal").style.display = "none"; });

  document.addEventListener("click", e => {
    const t = e.target;
    if (!(t instanceof HTMLElement)) return;
    if (t.dataset.open) openRequest(Number(t.dataset.open));
    else if (t.dataset.accept) acceptEvidence(Number(t.dataset.accept));
    else if (t.dataset.reject) rejectEvidence(Number(t.dataset.reject));
    else if (t.dataset.photo) viewPhoto(t.dataset.photo);
  });

  $("verifGenerate")?.addEventListener("click", () => action(() => json(
    `/requests/${current.request.id}/draft`,
    { method: "POST", body: JSON.stringify({ regenerate: !!current.request.draft_body }) }),
    "Draft generated for every open ingredient of this brand."));
  $("verifSave")?.addEventListener("click", () => action(() => json(
    `/requests/${current.request.id}/draft`,
    { method: "PUT", body: JSON.stringify({ subject: $("verifSubject").value, body: $("verifBody").value }) }),
    "Saved. Any earlier approval was voided: approve again."));
  $("verifApprove")?.addEventListener("click", () => {
    if (!confirm("Approve this draft exactly as saved? (Unsaved edits are not included.)")) return;
    action(() => json(`/requests/${current.request.id}/approve`, { method: "POST" }),
           "Approved. Export it (or use Open in mail app), send it yourself, then Mark sent.");
  });
  $("verifMarkSent")?.addEventListener("click", () => {
    const ids = (current.brand_group || []).filter(g => g.status === "approved").map(g => g.id);
    if (!ids.length) { msg("Only approved requests can be marked sent.", true); return; }
    if (!confirm(`Mark ${ids.length} request(s) as sent (${$("verifSentVia").value})?`)) return;
    action(() => json("/mark-sent", { method: "POST",
      body: JSON.stringify({ request_ids: ids, sent_via: $("verifSentVia").value }) }), "Marked sent.");
  });
  $("verifRecordReply")?.addEventListener("click", () => {
    const text = $("verifReply").value.trim();
    if (!text) { msg("Paste the brand's reply first.", true); return; }
    const concerns = Array.from(document.querySelectorAll(".verifConcern:checked")).map(c => c.value);
    action(() => json(`/requests/${current.request.id}/reply`, { method: "POST", body: JSON.stringify({
      reply_text: text, outcome: $("verifOutcome").value,
      evidence_url: $("verifReplyUrl").value.trim() || null, concerns_confirmed: concerns }) }),
      "Reply recorded as pending evidence. Review and accept it below to write the verified override.");
  });
})();
