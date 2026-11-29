// Gera um card SVG com estatísticas do GitHub (contribuições, stars, seguidores,
// repositórios, PRs, calendário do ano e linguagens).
//
// Uso:  node scripts/generate-stats.mjs            (usa a API do GitHub)
//       node scripts/generate-stats.mjs --mock     (dados falsos, para testar o visual)

import { writeFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";

const MOCK = process.argv.includes("--mock");
const LOGIN =
  process.env.GH_LOGIN || process.env.GITHUB_REPOSITORY_OWNER || "thonycodes";
const TOKEN = process.env.GH_TOKEN || process.env.GITHUB_TOKEN;
const OUT = process.env.OUT || "stats/github-stats.svg";

const ACCENT = "#00AAFF";
const LEVELS = ["#161f3d", "#0b3f73", "#0d62a8", "#0a85dd", ACCENT];

// ---------- Dados ----------

const QUERY = `
query($login: String!, $cursor: String) {
  user(login: $login) {
    name
    login
    followers { totalCount }
    pullRequests { totalCount }
    contributionsCollection {
      contributionCalendar {
        totalContributions
        weeks { contributionDays { contributionCount weekday } }
      }
    }
    repositories(ownerAffiliations: OWNER, isFork: false, first: 100, after: $cursor) {
      totalCount
      pageInfo { hasNextPage endCursor }
      nodes {
        stargazerCount
        languages(first: 10, orderBy: { field: SIZE, direction: DESC }) {
          edges { size node { name color } }
        }
      }
    }
  }
}`;

async function gql(cursor) {
  const res = await fetch("https://api.github.com/graphql", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${TOKEN}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ query: QUERY, variables: { login: LOGIN, cursor } }),
  });
  const json = await res.json();
  if (!res.ok || json.errors) {
    throw new Error("Erro na API do GitHub: " + JSON.stringify(json.errors ?? json));
  }
  return json.data.user;
}

async function fetchData() {
  if (!TOKEN) throw new Error("Defina GH_TOKEN ou GITHUB_TOKEN.");

  let user = await gql(null);
  const repos = [...user.repositories.nodes];
  let page = user.repositories.pageInfo;
  while (page.hasNextPage) {
    const next = await gql(page.endCursor);
    repos.push(...next.repositories.nodes);
    page = next.repositories.pageInfo;
  }

  const langs = {};
  let stars = 0;
  for (const r of repos) {
    stars += r.stargazerCount;
    for (const e of r.languages.edges) {
      const l = (langs[e.node.name] ??= { name: e.node.name, color: e.node.color, size: 0 });
      l.size += e.size;
    }
  }

  const cal = user.contributionsCollection.contributionCalendar;
  return {
    name: user.name || user.login,
    login: user.login,
    contributions: cal.totalContributions,
    stars,
    followers: user.followers.totalCount,
    repositories: user.repositories.totalCount,
    pullRequests: user.pullRequests.totalCount,
    weeks: cal.weeks.map((w) => w.contributionDays),
    languages: Object.values(langs).sort((a, b) => b.size - a.size),
  };
}

function mockData() {
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const weeks = Array.from({ length: 53 }, () =>
    Array.from({ length: 7 }, (_, weekday) => ({
      weekday,
      contributionCount: rnd() < 0.3 ? 0 : Math.floor(rnd() * 12),
    }))
  );
  const L = (name, color, size) => ({ name, color, size });
  return {
    name: "Anthony Bruno",
    login: "thonycodes",
    contributions: 2140,
    stars: 1284,
    followers: 312,
    repositories: 42,
    pullRequests: 186,
    weeks,
    languages: [
      L("TypeScript", "#3178c6", 457), L("Python", "#3572A5", 200),
      L("Go", "#00ADD8", 114), L("Rust", "#dea584", 76),
      L("Shell", "#89e051", 57), L("CSS", "#563d7c", 48),
      L("HTML", "#e34c26", 29), L("Dockerfile", "#384d54", 19),
    ],
  };
}

// ---------- SVG ----------

const esc = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmt = (n) => Number(n).toLocaleString("en-US");

function render(d) {
  const W = 860, H = 384;
  const font = "'Segoe UI', Ubuntu, 'Helvetica Neue', Arial, sans-serif";

  // Estatísticas do topo (alinhadas à direita)
  const stats = [
    [d.contributions, "contributions", 364],
    [d.stars, "stars", 478],
    [d.followers, "followers", 593],
    [d.repositories, "repositories", 708],
    [d.pullRequests, "pull requests", 822],
  ]
    .map(
      ([v, label, x]) =>
        `<text x="${x}" y="52" text-anchor="end" font-size="22" font-weight="700" fill="${ACCENT}">${fmt(v)}</text>` +
        `<text x="${x}" y="72" text-anchor="end" font-size="12.5" fill="#8b93a8">${label}</text>`
    )
    .join("\n  ");

  // Calendário
  const counts = d.weeks.flat().map((x) => x.contributionCount);
  const max = Math.max(1, ...counts);
  const level = (c) => (c === 0 ? 0 : Math.min(4, Math.ceil((c / max) * 4)));
  const pitch = 14.6, size = 11, gx = 52, gy = 132;
  const cells = d.weeks
    .map((days, wi) =>
      days
        .map(
          (day) =>
            `<rect x="${(gx + wi * pitch).toFixed(1)}" y="${(gy + day.weekday * pitch).toFixed(1)}" width="${size}" height="${size}" rx="3" fill="${LEVELS[level(day.contributionCount)]}"/>`
        )
        .join("")
    )
    .join("\n    ");

  // Linguagens (top 8, normalizado para 100%)
  const top = d.languages.slice(0, 8);
  const total = top.reduce((s, l) => s + l.size, 0) || 1;
  const barX = 37, barW = 785;
  let acc = 0;
  const segs = top
    .map((l) => {
      const w = (l.size / total) * barW;
      const r = `<rect x="${(barX + acc).toFixed(2)}" y="287" width="${w.toFixed(2)}" height="10" fill="${l.color || "#8b93a8"}"/>`;
      acc += w;
      return r;
    })
    .join("");

  const colX = [37, 236, 430, 628];
  const legend = top
    .map((l, i) => {
      const x = colX[i % 4], y = i < 4 ? 316 : 336;
      const pct = ((l.size / total) * 100).toFixed(1);
      return (
        `<circle cx="${x + 5}" cy="${y - 4}" r="5" fill="${l.color || "#8b93a8"}"/>` +
        `<text x="${x + 17}" y="${y}" font-size="13" fill="#e6e9f2">${esc(l.name)} <tspan fill="#8b93a8">${pct}%</tspan></text>`
      );
    })
    .join("\n  ");

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="${font}" role="img" aria-label="Estatísticas do GitHub de ${esc(d.name)}">
  <defs><clipPath id="bar"><rect x="${barX}" y="287" width="${barW}" height="10" rx="5"/></clipPath></defs>
  <rect width="${W}" height="${H}" rx="14" fill="#020b26"/>

  <text x="37" y="52" font-size="22" font-weight="700" fill="#ffffff">${esc(d.name)}</text>
  <text x="37" y="74" font-size="13" fill="#8b93a8">@${esc(d.login)}</text>
  ${stats}

  <text x="37" y="117" font-size="13" font-weight="700" fill="#ffffff">The year</text>
  <g>
    ${cells}
  </g>

  <text x="37" y="271" font-size="13" font-weight="700" fill="#ffffff">Languages</text>
  <g clip-path="url(#bar)">${segs}</g>
  ${legend}
</svg>
`;
}

// ---------- Execução ----------

const data = MOCK ? mockData() : await fetchData();
mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, render(data));
console.log(`Gerado: ${OUT}`);
