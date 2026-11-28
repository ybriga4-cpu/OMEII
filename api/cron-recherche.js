/*
 * api/cron-recherche.js — analyse de recherche hebdomadaire OMEII (Vercel Cron, samedi 06:00 UTC)
 *
 * Chaque samedi : Claude cherche l'actualité économique marocaine de la semaine (outil de recherche web),
 * choisit un ou deux sujets et rédige une analyse académique de 1 000 à 2 000 mots
 * (introduction : contexte + problématique ; deux parties ; conclusion ; références).
 * Elle est classée dans un des trois axes de la page Recherche (économie, commerce, investissement).
 *
 * Écrit dans :
 *   - assets/data/recherches-brouillons.json  (mode "brouillon", défaut : relecture avant publication)
 *   - assets/data/recherches.json             (mode "publie")
 *
 * Variables d'environnement (Vercel, Production) :
 *   CRON_SECRET, ANTHROPIC_API_KEY, GITHUB_TOKEN   (déjà en place)
 *   ARTICLE_AUTO=on                                 (même interrupteur que l'article du jour)
 *   RECHERCHE_MODE     "brouillon" (défaut) ou "publie"
 *   RECHERCHE_MODEL    optionnel, défaut "claude-sonnet-5-5"
 *   GITHUB_REPO / GITHUB_BRANCH   optionnels (défaut ybriga4-cpu/OMEII, main)
 */

const AXES = ["economie", "commerce", "investissement"];
const PREFIXES = ["Analyse", "Point de vue", "Réflexion", "Perspective", "Regard", "Essai"];
const MIN_WORDS = 1000, MAX_WORDS = 2000;
const GH = "https://api.github.com";

const SYSTEM = `Tu es chercheur en économie, rédacteur pour OMEII, observatoire marocain de l'économie, du commerce international et de l'investissement (association à but non lucratif).

MISSION
1. Avec l'outil de recherche web, repère l'actualité économique marocaine des sept derniers jours (économie, commerce international, investissement). Utilise plusieurs recherches distinctes, privilégie les sources officielles et la presse économique reconnue.
2. Choisis UN ou DEUX sujets de la semaine qui forment un fil argumentatif cohérent.
3. Rédige une analyse académique, en français, de 1300 à 1700 mots, avec un point de vue personnel assumé, argumenté et nuancé (une thèse claire, des contre-arguments discutés).

FORME (dissertation)
- Titre commençant par l'un de ces mots : ${PREFIXES.join(", ")}, suivi de deux-points et d'un titre précis.
- Résumé de 60 à 90 mots et 4 à 6 mots-clés.
- Introduction : contexte (deux paragraphes), problématique (une question centrale formulée explicitement), annonce du plan.
- Deux parties (I et II), chacune avec deux sous-parties (A et B) de deux à trois paragraphes.
- Conclusion (deux paragraphes) : réponse à la problématique, limites, ouverture.
- Style académique : registre soutenu, impersonnel ou « nous », connecteurs logiques, pas de listes à puces.

RIGUEUR
- Chaque donnée factuelle (chiffre, date, décision, citation) doit provenir de tes recherches et être suivie d'un renvoi numéroté [1], [2]… qui correspond à la liste « references ». N'invente aucune donnée, aucune source, aucune URL. Si un fait n'est pas vérifié, ne l'utilise pas.
- Distingue clairement les faits sourcés et ton interprétation.
- Aucun conseil d'investissement personnalisé ; ne cite aucune personne privée.
- « references » : 4 à 10 sources réellement consultées ; chaque URL doit provenir des résultats de recherche.

SORTIE
Réponds UNIQUEMENT par un objet JSON (sans texte autour, sans balises) :
{
 "title": "Analyse : …",
 "axis": "economie" | "commerce" | "investissement",
 "abstract": "…",
 "keywords": ["…"],
 "introduction": {"contexte": ["§1", "§2"], "problematique": ["…"], "annonce_plan": "…"},
 "parties": [
   {"titre": "I. …", "sous_parties": [{"titre": "A. …", "paragraphs": ["…"]}, {"titre": "B. …", "paragraphs": ["…"]}]},
   {"titre": "II. …", "sous_parties": [{"titre": "A. …", "paragraphs": ["…"]}, {"titre": "B. …", "paragraphs": ["…"]}]}
 ],
 "conclusion": ["…", "…"],
 "references": [{"label": "Organisme ou média, titre, date", "url": "https://…"}]
}`;

async function ghGet(repo, branch, path, token) {
  const r = await fetch(`${GH}/repos/${repo}/contents/${path}?ref=${branch}`, {
    headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "User-Agent": "omeii-cron" }
  });
  if (r.status === 404) return { sha: null, json: { items: [] } };
  if (!r.ok) throw new Error(`GitHub GET ${path}: ${r.status}`);
  const d = await r.json();
  return { sha: d.sha, json: JSON.parse(Buffer.from(d.content, "base64").toString("utf-8")) };
}

async function ghPut(repo, branch, path, json, sha, message, token) {
  const body = { message, branch, content: Buffer.from(JSON.stringify(json, null, 2), "utf-8").toString("base64") };
  if (sha) body.sha = sha;
  const r = await fetch(`${GH}/repos/${repo}/contents/${path}`, {
    method: "PUT",
    headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "User-Agent": "omeii-cron", "Content-Type": "application/json" },
    body: JSON.stringify(body)
  });
  if (!r.ok) throw new Error(`GitHub PUT ${path}: ${r.status} ${await r.text()}`);
}

// Appel à Claude avec recherche web ; renvoie { article, urls } (urls = sources réellement trouvées).
async function generate(today, previousTitles, feedback) {
  const urls = new Set();
  const messages = [{ role: "user", content:
    `Nous sommes le ${today}. Rédige l'analyse de la semaine.\n` +
    (previousTitles.length ? `Évite de reprendre ces sujets déjà traités :\n- ${previousTitles.join("\n- ")}\n` : "") +
    (feedback ? `\nCorrection demandée suite au contrôle précédent : ${feedback}\n` : "") }];
  let finalText = "";

  for (let round = 0; round < 4; round++) {
    const r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "x-api-key": process.env.ANTHROPIC_API_KEY, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      body: JSON.stringify({
        model: process.env.RECHERCHE_MODEL || "claude-sonnet-5-5",
        max_tokens: 9000,
        system: SYSTEM,
        tools: [{ type: "web_search_20250305", name: "web_search", max_uses: 6 }],
        messages
      })
    });
    if (!r.ok) throw new Error(`Anthropic: ${r.status} ${await r.text()}`);
    const data = await r.json();
    for (const b of data.content || []) {
      if (b.type === "web_search_tool_result" && Array.isArray(b.content)) {
        b.content.forEach((x) => { if (x && x.url) urls.add(x.url); });
      }
    }
    finalText = (data.content || []).filter((b) => b.type === "text").map((b) => b.text).join("\n");
    if (data.stop_reason === "pause_turn") { messages.push({ role: "assistant", content: data.content }); continue; }
    break;
  }

  const a = finalText.indexOf("{"), z = finalText.lastIndexOf("}");
  let article = null;
  if (a !== -1 && z > a) { try { article = JSON.parse(finalText.slice(a, z + 1)); } catch (e) { article = null; } }
  return { article, urls };
}

function wordCount(art) {
  const parts = [art.title, art.abstract, ...(art.introduction?.contexte || []), ...(art.introduction?.problematique || []),
    art.introduction?.annonce_plan || "", ...(art.conclusion || [])];
  (art.parties || []).forEach((p) => { parts.push(p.titre); (p.sous_parties || []).forEach((s) => { parts.push(s.titre, ...(s.paragraphs || [])); }); });
  return parts.filter(Boolean).join(" ").split(/\s+/).filter(Boolean).length;
}

// Garde-fous : renvoie un message d'erreur (utilisé comme consigne de correction) ou null si l'article est conforme.
function validate(art, urls) {
  if (!art) return "la réponse n'était pas un JSON valide";
  const prefix = PREFIXES.find((p) => new RegExp(`^${p}\\s*[:\\-–—]`, "i").test(String(art.title || "").trim()));
  if (!prefix) return `le titre doit commencer par l'un de ces mots suivi de deux-points : ${PREFIXES.join(", ")}`;
  if (!AXES.includes(art.axis)) return "axis doit valoir economie, commerce ou investissement";
  if (!art.abstract || !Array.isArray(art.keywords) || !art.keywords.length) return "résumé ou mots-clés manquants";
  const i = art.introduction || {};
  if (!Array.isArray(i.contexte) || !i.contexte.length || !Array.isArray(i.problematique) || !i.problematique.length) return "introduction incomplète (contexte et problématique)";
  if (!Array.isArray(art.parties) || art.parties.length !== 2) return "il faut exactement deux parties";
  for (const p of art.parties) {
    if (!p.titre || !Array.isArray(p.sous_parties) || p.sous_parties.length !== 2 ||
        p.sous_parties.some((s) => !s.titre || !Array.isArray(s.paragraphs) || !s.paragraphs.length)) return "chaque partie doit avoir deux sous-parties avec des paragraphes";
  }
  if (!Array.isArray(art.conclusion) || !art.conclusion.length) return "conclusion manquante";
  const refs = Array.isArray(art.references) ? art.references : [];
  if (refs.length < 3) return "au moins trois références sont nécessaires";
  const bad = refs.find((r) => !r || !r.url || !urls.has(r.url));
  if (bad) return `une référence ne provient pas des résultats de recherche (${bad && bad.url})`;
  const body = JSON.stringify([art.introduction, art.parties, art.conclusion]);
  if (!/\[\d+\]/.test(body)) return "les données factuelles doivent être suivies de renvois numérotés [1], [2]…";
  if (/https?:\/\/|www\./i.test(body)) return "aucun lien dans le corps du texte";
  const n = wordCount(art);
  if (n < MIN_WORDS) return `texte trop court (${n} mots) : il faut entre ${MIN_WORDS} et ${MAX_WORDS} mots, visez 1500`;
  if (n > MAX_WORDS) return `texte trop long (${n} mots) : il faut entre ${MIN_WORDS} et ${MAX_WORDS} mots, visez 1500`;
  return null;
}

module.exports = async (req, res) => {
  const log = (o) => console.log(JSON.stringify({ fn: "cron-recherche", ...o }));

  const secret = process.env.CRON_SECRET;
  if (!secret || (req.headers.authorization || "") !== `Bearer ${secret}`) return res.status(401).json({ error: "unauthorized" });
  if (process.env.ARTICLE_AUTO !== "on") { log({ skipped: "ARTICLE_AUTO != on" }); return res.status(200).json({ skipped: true }); }
  const missing = ["ANTHROPIC_API_KEY", "GITHUB_TOKEN"].filter((k) => !process.env[k]);
  if (missing.length) { log({ error: "variables manquantes", missing }); return res.status(500).json({ error: "missing env", missing }); }

  const repo = process.env.GITHUB_REPO || "ybriga4-cpu/OMEII";
  const branch = process.env.GITHUB_BRANCH || "main";
  const token = process.env.GITHUB_TOKEN;
  const mode = process.env.RECHERCHE_MODE === "publie" ? "publie" : "brouillon";
  const today = new Date().toISOString().slice(0, 10);
  const id = `recherche-${today}`;
  const targetPath = mode === "publie" ? "assets/data/recherches.json" : "assets/data/recherches-brouillons.json";

  try {
    const [pub, dra] = await Promise.all([
      ghGet(repo, branch, "assets/data/recherches.json", token),
      ghGet(repo, branch, "assets/data/recherches-brouillons.json", token)
    ]);
    const known = [...(pub.json.items || []), ...(dra.json.items || [])];
    if (known.some((i) => i.id === id)) { log({ skipped: "déjà généré", id }); return res.status(200).json({ skipped: true, id }); }
    const previous = known.slice(0, 12).map((i) => i.title).filter(Boolean);

    let art = null, feedback = "";
    for (let attempt = 1; attempt <= 2 && !art; attempt++) {
      const { article, urls } = await generate(today, previous, feedback);
      const problem = validate(article, urls);
      if (problem) { log({ rejected: id, attempt, reason: problem }); feedback = problem; } else art = article;
    }
    if (!art) { log({ error: "analyse rejetée deux fois", id }); return res.status(500).json({ error: "rejected" }); }

    const kind = PREFIXES.find((p) => new RegExp(`^${p}\\s*[:\\-–—]`, "i").test(art.title.trim()));
    const item = {
      id, status: mode === "publie" ? "publie" : "brouillon", kind, axis: art.axis, date: today,
      title: art.title.trim(), abstract: art.abstract.trim(), keywords: art.keywords.map(String),
      introduction: art.introduction, parties: art.parties, conclusion: art.conclusion,
      references: art.references.map((r) => ({ label: String(r.label || r.url), url: r.url })),
      words: wordCount(art), ai: true
    };
    const target = mode === "publie" ? pub : dra;
    target.json.items = target.json.items || [];
    target.json.items.unshift(item);
    await ghPut(repo, branch, targetPath, target.json, target.sha, `Analyse de la semaine (${mode}) : ${item.title}`, token);
    log({ ok: true, id, mode, axis: item.axis, words: item.words });
    return res.status(200).json({ ok: true, id, mode, words: item.words });
  } catch (e) {
    log({ error: String(e.message || e) });
    return res.status(500).json({ error: "failed" });
  }
};
