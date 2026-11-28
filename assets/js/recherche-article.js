/* OMEII — lecture d'une analyse de recherche (assets/data/recherches.json), via ?id= */
(function () {
  "use strict";
  var AXES = { economie: "Économie", commerce: "Commerce international", investissement: "Investissement" };

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function safeUrl(u) { return /^https?:\/\//i.test(u || "") ? u : "#"; }
  function paras(list) { return (list || []).map(function (p) { return "<p>" + esc(p) + "</p>"; }).join(""); }
  function fmtDate(d) {
    var dt = new Date(d + "T12:00:00");
    return isNaN(dt) ? esc(d) : dt.toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" });
  }

  // Signature de fin de texte : « Publié le JJ/MM/AAAA » puis « YB pour OMEII. »
  function signatureMarkup(d) {
    var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(d || "");
    var date = m ? m[3] + "/" + m[2] + "/" + m[1] : esc(d);
    return '<p class="rs-signature">Publié le : ' + date + '<br>YB pour OMEII.</p>';
  }

  function partMarkup(part) {
    return '<h2 class="rs-h2">' + esc(part.titre) + "</h2>" +
      (part.sous_parties || []).map(function (sp) {
        return '<h3 class="rs-h3">' + esc(sp.titre) + "</h3>" + paras(sp.paragraphs);
      }).join("");
  }

  function articleMarkup(a) {
    var intro = a.introduction || {};
    var refs = (a.references || []).map(function (r) {
      return '<li><a href="' + esc(safeUrl(r.url)) + '" target="_blank" rel="noopener noreferrer">' + esc(r.label || r.url) + "</a></li>";
    }).join("");
    return '<article class="rs-article">' +
      '<div class="rs-meta"><span class="pub-tag">' + esc(a.kind || "Analyse") + " — " + esc(AXES[a.axis] || a.axis) + "</span>" +
      '<span class="rs-byline">OMEII · ' + fmtDate(a.date) + (a.words ? " · " + esc(a.words) + " mots" : "") + "</span></div>" +
      '<h1 class="rs-title">' + esc(a.title) + "</h1>" +
      (a.abstract ? '<div class="rs-abstract"><strong>Résumé.</strong> ' + esc(a.abstract) + "</div>" : "") +
      ((a.keywords || []).length ? '<p class="rs-keywords"><strong>Mots-clés :</strong> ' + a.keywords.map(esc).join(" · ") + "</p>" : "") +
      '<h2 class="rs-h2">Introduction</h2>' +
      '<h3 class="rs-h3">Contexte</h3>' + paras(intro.contexte) +
      '<h3 class="rs-h3">Problématique</h3>' + paras(intro.problematique) +
      (intro.annonce_plan ? "<p>" + esc(intro.annonce_plan) + "</p>" : "") +
      (a.parties || []).map(partMarkup).join("") +
      '<h2 class="rs-h2">Conclusion</h2>' + paras(a.conclusion) +
      signatureMarkup(a.date) +
      (refs ? '<h2 class="rs-h2">Références</h2><ol class="rs-refs">' + refs + "</ol>" : "") +
      '<p class="note-box rs-note">Cette analyse exprime un point de vue argumenté. Elle a été rédigée avec l\'aide d\'une intelligence artificielle à partir de sources publiques, citées ci-dessus ; vérifiez les données auprès des sources avant toute utilisation.</p>' +
      "</article>";
  }

  function init() {
    var el = document.getElementById("research-article");
    if (!el) return;
    var id = new URLSearchParams(location.search).get("id");
    fetch("assets/data/recherches.json").then(function (r) {
      if (!r.ok) throw new Error("load");
      return r.json();
    }).then(function (d) {
      var found = (d.items || []).filter(function (i) { return i.id === id && i.status !== "brouillon"; })[0];
      if (!found) { el.innerHTML = '<p class="empty-state">Cette analyse est introuvable.</p>'; return; }
      document.title = found.title + " — OMEII";
      el.innerHTML = articleMarkup(found);
    }).catch(function () {
      el.innerHTML = '<p class="empty-state">Analyse indisponible pour le moment.</p>';
    });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
