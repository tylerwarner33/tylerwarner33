// Builds the GitHub profile: the SVG images in assets/ and README.md.
//
// Input:  profile.json (the sections, the groups, and the repositories to show).
// Data:   the GitHub REST API. The script keeps the last good response in data/github.json,
//         so that a build with no network still works.
// Output: assets/*.svg and README.md. Do not edit them by hand.
//
// Run:    node scripts/build-profile.mjs            (reads the API, then builds)
//         node scripts/build-profile.mjs --offline  (builds from data/github.json only)
//
// The colors and the fonts are the design system of tylerwarner.dev (Web/styles/site.css).
// The script uses no package: Node 20 or later only.

import { createHash } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const offline = process.argv.includes("--offline");

// --- Design system ---------------------------------------------------------------------------

const dark = { bg: "#0e1013", panel: "#15181d", line: "#262b33", dim: "#2c323b", text: "#e7e9ec", muted: "#8b93a1" };
// The site is dark only. The light set is for the section headings, which sit on the page of GitHub.
const light = { bg: "#ffffff", panel: "#f6f8fa", line: "#d8dde3", dim: "#d0d5dc", text: "#0e1013", muted: "#59606b" };
const accent = "#ff6a1a";
const sans = `'Segoe UI', system-ui, -apple-system, 'Helvetica Neue', sans-serif`;
const mono = `'Cascadia Mono', 'Cascadia Code', Consolas, ui-monospace, Menlo, monospace`;
const logoPath = "M4 4L60 4L51 13L36.5 13L36.5 27L27.5 36L27.5 13L13 13ZM4 13L13 22L13 44.04L19.96 51L21.5 51L36.5 36L47.77 47.27L51 44.04L51 22L60 13L60 47.77L47.77 60L36.5 48.73L25.23 60L16.23 60L4 47.77Z";

// The average width of one character, as a part of the font size. An SVG in an <img> cannot
// measure text, so the script estimates the width to wrap and to fit the text.
const sansWidth = 0.54;
const wrapWidth = 0.49;
const monoWidth = 0.58;

// --- GitHub data -----------------------------------------------------------------------------

async function gitHub(path) {
	const headers = { Accept: "application/vnd.github+json", "User-Agent": "profile-readme-builder" };
	if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
	const response = await fetch(`https://api.github.com${path}`, { headers });
	if (!response.ok) throw new Error(`GitHub API ${response.status} for ${path}`);
	return response.json();
}

function pickRepo(repo) {
	return {
		name: repo.name,
		fullName: repo.full_name,
		url: repo.html_url,
		description: repo.description ?? "",
		language: repo.language ?? "",
		stars: repo.stargazers_count,
		pushedAt: repo.pushed_at,
		fork: repo.fork,
		archived: repo.archived,
	};
}

async function loadGitHubData(profile) {
	const cachePath = join(root, "data", "github.json");
	if (offline) return JSON.parse(await readFile(cachePath, "utf8"));
	try {
		// Leave out this repository. Each build pushes to it, so its push date would change on each run,
		// and the daily workflow would then make a commit each day with no real change.
		const repos = (await gitHub(`/users/${profile.user}/repos?type=owner&per_page=100&sort=pushed`))
			.filter((repo) => repo.name !== profile.user)
			.map(pickRepo);
		const search = await gitHub(`/search/issues?per_page=100&q=${encodeURIComponent(`author:${profile.user} type:pr -user:${profile.user}`)}`);
		const pulls = search.items.map((item) => ({
			repo: item.repository_url.replace("https://api.github.com/repos/", ""),
			title: item.title,
			url: item.html_url,
			state: item.pull_request?.merged_at ? "merged" : item.state,
			createdAt: item.created_at,
		}));
		const upstream = {};
		for (const fullName of new Set(pulls.map((pull) => pull.repo))) {
			upstream[fullName] = pickRepo(await gitHub(`/repos/${fullName}`));
		}
		const data = { repos, pulls, upstream };
		await mkdir(dirname(cachePath), { recursive: true });
		await writeFile(cachePath, JSON.stringify(data, null, "\t") + "\n");
		return data;
	} catch (error) {
		console.warn(`${error.message}. The build uses data/github.json.`);
		return JSON.parse(await readFile(cachePath, "utf8"));
	}
}

// --- SVG helpers -----------------------------------------------------------------------------

const escape = (text) => String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function svg(width, height, body, title) {
	return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${escape(title)}">
<title>${escape(title)}</title>
${body}
</svg>
`;
}

function text(x, y, content, { size, family = sans, weight = 400, fill, spacing = 0, anchor = "start", upper = false }) {
	const value = upper ? content.toUpperCase() : content;
	const letterSpacing = spacing ? ` letter-spacing="${spacing}"` : "";
	return `<text x="${x}" y="${y}" font-family="${family}" font-size="${size}" font-weight="${weight}" fill="${fill}" text-anchor="${anchor}"${letterSpacing}>${escape(value)}</text>`;
}

function textWidth(content, size, family = sans, spacing = 0) {
	return content.length * size * (family === mono ? monoWidth : sansWidth) + content.length * spacing;
}

// Splits the text into lines that fit the width. The last line ends with "..." if text is left.
function wrap(content, size, width, maxLines) {
	const perLine = Math.floor(width / (size * wrapWidth));
	const words = content.split(/\s+/).filter(Boolean);
	const lines = [];
	let line = "";
	for (const word of words) {
		const next = line ? `${line} ${word}` : word;
		if (next.length <= perLine) { line = next; continue; }
		lines.push(line);
		line = word;
		if (lines.length === maxLines) break;
	}
	if (lines.length < maxLines && line) { lines.push(line); line = ""; }
	if (line || words.join(" ").length > lines.join(" ").length) {
		let last = lines[maxLines - 1] ?? "";
		while (last.length + 3 > perLine) last = last.slice(0, last.lastIndexOf(" "));
		lines[maxLines - 1] = `${last.replace(/[,.:;]$/, "")}...`;
	}
	return lines;
}

// A label in a box, like the tags of the site. Returns the SVG and the width.
function chip(x, y, label, strong, height = 19) {
	const size = 9.5;
	const width = Math.round(textWidth(label, size, mono, 1) + 14);
	const stroke = strong ? accent : dark.line;
	const fill = strong ? accent : dark.muted;
	const body = `<rect x="${x + 0.5}" y="${y + 0.5}" width="${width - 1}" height="${height - 1}" rx="3" fill="none" stroke="${stroke}"/>`
		+ text(x + 7, y + height / 2 + 3.5, label, { size, family: mono, fill, spacing: 1, upper: true });
	return { body, width };
}

const month = (iso) => iso ? new Date(iso).toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "UTC" }) : "";

// --- Images ----------------------------------------------------------------------------------

const cardWidth = 440;
// The same visible space on the four sides of a card.
const cardPadding = 16;
const cardInner = cardWidth - 2 * cardPadding;
// The vertical layout of a card, in pixels. Each value is a text baseline or the top of a box.
const cardLayout = {
	tagsTop: cardPadding,
	tagsHeight: 16,
	// The accent bar and the header text are centered on the tags.
	barTop: cardPadding + 6,
	headerBaseline: cardPadding + 11.5,
	titleBaseline: cardPadding + 39,
	descriptionBaseline: cardPadding + 61,
	descriptionLineHeight: 18,
	// From the last baseline: the descenders of the text (about 3 px), then the padding.
	bottom: cardPadding + 3,
};
// The header text starts after the accent bar (28 px) and a gap (12 px).
const cardHeaderX = cardPadding + 40;

const cardLines = ({ description }) => wrap(description || "No description.", 13, cardInner, 2);

// The height that one card needs. Both cards in a row get the larger height (see cardRows).
function cardHeightFor(spec) {
	return cardLayout.descriptionBaseline + (cardLines(spec).length - 1) * cardLayout.descriptionLineHeight + cardLayout.bottom;
}

// One repository. The layout copies a focus item of the site: accent bar, mono label, title, text.
// The header row has the label and the meta at the left, and the tags at the right.
// The tags are in the header, so that each card has the same space at the bottom.
function card(spec, cardHeight) {
	const { eyebrow, title, description, chips, meta } = spec;
	const titleSize = Math.min(19, Math.floor(cardInner / (title.length * sansWidth)));
	const lines = cardLines(spec);
	const label = eyebrow.toUpperCase();
	const metaText = meta ? `  ·  ${meta.toUpperCase()}` : "";
	const header = `<text x="${cardHeaderX}" y="${cardLayout.headerBaseline}" font-family="${mono}" font-size="10" fill="${accent}" letter-spacing="1.2">`
		+ `${escape(label)}<tspan fill="${dark.muted}">${escape(metaText)}</tspan></text>`;
	let body = `<rect x="0.5" y="0.5" width="${cardWidth - 1}" height="${cardHeight - 1}" rx="6" fill="${dark.panel}" stroke="${dark.line}"/>`
		+ `<rect x="${cardPadding}" y="${cardLayout.barTop}" width="28" height="4" fill="${accent}"/>`
		+ header
		+ text(cardPadding, cardLayout.titleBaseline, title, { size: titleSize, weight: 600, fill: dark.text, spacing: -0.2 });
	lines.forEach((line, index) => { body += text(cardPadding, cardLayout.descriptionBaseline + index * cardLayout.descriptionLineHeight, line, { size: 13, fill: dark.muted }); });

	// The tags end at the right edge, in their order. A tag that would touch the header text is left out.
	// SVG shows a run of spaces as one space, so the width is for one space also.
	const headerEnd = cardHeaderX + textWidth((label + metaText).replace(/\s+/g, " "), 10, mono, 1.2) + 10;
	const fitting = [];
	let total = 0;
	for (const item of chips) {
		const width = chip(0, 0, item.label, item.strong).width;
		if (cardWidth - cardPadding - (total + width) < headerEnd) break;
		fitting.push({ ...item, width });
		total += width + 6;
	}
	let x = cardWidth - cardPadding - (total - 6);
	for (const { label: tag, strong, width } of fitting) {
		body += chip(x, cardLayout.tagsTop, tag, strong, cardLayout.tagsHeight).body;
		x += width + 6;
	}
	return svg(cardWidth, cardHeight, body, `${title}: ${description}`);
}

// The top of the profile: the hero of the site at the left, the configurator panel at the right.
function banner(profile, stats, recent) {
	const width = 880;
	const height = 300;
	let body = `<defs><pattern id="dots" width="16" height="16" patternUnits="userSpaceOnUse"><circle cx="1" cy="1" r="1" fill="${dark.dim}"/></pattern></defs>`
		+ `<rect x="0.5" y="0.5" width="${width - 1}" height="${height - 1}" rx="8" fill="${dark.bg}" stroke="${dark.line}"/>`
		+ `<rect x="1" y="1" width="${width - 2}" height="${height - 2}" rx="8" fill="url(#dots)" opacity="0.55"/>`
		+ `<path transform="translate(40 34) scale(0.5) translate(-4 -4)" fill="${accent}" d="${logoPath}"/>`
		+ text(78, 55, profile.name, { size: 16, weight: 700, fill: dark.text, spacing: -0.2 })
		+ text(40, 104, profile.role, { size: 11, family: mono, fill: accent, spacing: 1.6, upper: true })
		+ text(38, 152, "Configure.", { size: 42, weight: 600, fill: dark.text, spacing: -1.4 })
		+ text(38, 198, "Generate. ", { size: 42, weight: 600, fill: dark.text, spacing: -1.4 })
			.replace("</text>", `<tspan fill="${accent}">Assemble.</tspan></text>`);
	wrap(profile.tagline, 15, 440, 2).forEach((line, index) => {
		body += text(40, 236 + index * 22, line, { size: 15, fill: dark.muted });
	});

	// The panel, with the same parts as the configurator: the summary row, the labels, the stats.
	const px = 560, py = 28, pw = 292, ph = 244;
	body += `<rect x="${px + 0.5}" y="${py + 0.5}" width="${pw - 1}" height="${ph - 1}" rx="6" fill="${dark.panel}" fill-opacity="0.92" stroke="${dark.line}"/>`
		+ `<circle cx="${px + 18}" cy="${py + 21}" r="3.5" fill="${accent}"/><circle cx="${px + 18}" cy="${py + 21}" r="7" fill="${accent}" opacity="0.18"/>`
		+ text(px + 32, py + 25, "Workbench", { size: 11, family: mono, weight: 600, fill: dark.text, spacing: 1.3, upper: true })
		+ text(px + pw - 14, py + 25, "Building", { size: 10, family: mono, fill: dark.muted, anchor: "end" })
		+ `<line x1="${px}" y1="${py + 42.5}" x2="${px + pw}" y2="${py + 42.5}" stroke="${dark.line}"/>`
		+ text(px + 14, py + 64, "Recently pushed", { size: 9.5, family: mono, fill: dark.muted, spacing: 1.2, upper: true });
	recent.forEach((repo, index) => {
		const y = py + 86 + index * 20;
		const maxChars = Math.floor((pw - 96) / (11 * monoWidth));
		const name = repo.name.length > maxChars ? `${repo.name.slice(0, maxChars - 3)}...` : repo.name;
		body += text(px + 14, y, name, { size: 11, family: mono, fill: dark.text })
			+ text(px + pw - 14, y, month(repo.pushedAt), { size: 11, family: mono, fill: dark.muted, anchor: "end" });
	});
	const sy = py + 86 + recent.length * 20 - 2;
	body += `<line x1="${px + 14}" y1="${sy}" x2="${px + pw - 14}" y2="${sy}" stroke="${dark.line}"/>`;
	stats.forEach(([label, value], index) => {
		const y = sy + 22 + index * 20;
		body += text(px + 14, y, label, { size: 11, family: mono, fill: dark.muted })
			+ text(px + pw - 14, y, value, { size: 11, family: mono, fill: dark.text, anchor: "end" });
	});
	return svg(width, height, body, `${profile.name} - ${profile.role}. ${profile.tagline}`);
}

// A section heading, like the focus list of the site: the dim number, the accent bar, the title.
function sectionHeading(number, title, description, colors) {
	const width = 880;
	const body = text(0, 58, number, { size: 46, weight: 600, fill: colors.dim, spacing: -1.8 })
		+ `<rect x="78" y="14" width="28" height="4" fill="${accent}"/>`
		+ text(78, 50, title, { size: 26, weight: 600, fill: colors.text, spacing: -0.5 })
		+ text(78, 76, description, { size: 14, fill: colors.muted });
	return svg(width, 88, body, `${number} ${title}. ${description}`);
}

// A group heading, like the labels of the panel: mono capitals and a line to the right.
function groupHeading(title, count, colors) {
	const width = 880;
	const label = `${title} / ${String(count).padStart(2, "0")}`;
	const end = textWidth(label, 11, mono, 1.6) + 14;
	const body = text(0, 18, label, { size: 11, family: mono, fill: colors.muted, spacing: 1.6, upper: true })
		+ `<line x1="${end}" y1="14.5" x2="${width}" y2="14.5" stroke="${colors.line}"/>`;
	return svg(width, 28, body, title);
}

// GitHub shows a text link in its own blue, with no way to change it. So each link on the page
// is an image in the design system: a menu tab, a link chip, or a label with no link.

// A tab of the menu: the number in the accent color, then the title.
// A button that opens another page (external) has no number, and ends with an arrow, like the link chips.
function navTab(number, title, external = false) {
	// The capitals are 12 px from the top and the bottom of the 32 px tab (baseline 20, cap height 8),
	// so the sides are 12 px too. The text is one centered line, so that the space at the left and the
	// right is the same, also where the width estimate of the font is not exact.
	// The small letter spacing lets the full menu row fit on one line in the README column (about 845 px).
	const size = 11;
	const spacing = 0.8;
	const padding = 12;
	const gap = " ";
	const label = [number, title.toUpperCase()].filter(Boolean).join(gap) + (external ? ` ↗` : "");
	const width = Math.round(padding + textWidth(label, size, mono, spacing) + padding);
	const numberPart = number ? `<tspan fill="${accent}">${escape(number)}</tspan>${gap}` : "";
	const arrowPart = external ? ` <tspan fill="${accent}">↗</tspan>` : "";
	const body = `<rect x="0.5" y="0.5" width="${width - 1}" height="31" rx="4" fill="${dark.bg}" stroke="${dark.line}"/>`
		+ `<text x="${width / 2}" y="20" font-family="${mono}" font-size="${size}" fill="${dark.text}" letter-spacing="${spacing}" text-anchor="middle" xml:space="preserve">`
		+ `${numberPart}${escape(title.toUpperCase())}${arrowPart}</text>`;
	return svg(width, 32, body, number ? `${number} ${title}` : title);
}

// A small link, like a tag of a card, with an arrow that shows it opens a page.
function linkChip(label) {
	const size = 10.5;
	const spacing = 0.4;
	const width = Math.round(12 + textWidth(label, size, mono, spacing) + 8 + 10 + 10);
	const body = `<rect x="0.5" y="0.5" width="${width - 1}" height="23" rx="3" fill="${dark.panel}" stroke="${dark.line}"/>`
		+ text(12, 16, label, { size, family: mono, fill: dark.text, spacing })
		+ text(width - 10, 16, "↗", { size, family: mono, fill: accent, anchor: "end" });
	return svg(width, 24, body, label);
}

// A label with no link, in front of the link chips. It sits on the page, so it has a light and a dark version.
function pageLabel(label, colors) {
	const size = 10;
	const spacing = 1.4;
	const width = Math.round(textWidth(label, size, mono, spacing) + 6);
	return svg(width, 24, text(0, 16, label, { size, family: mono, fill: colors.muted, spacing, upper: true }), label);
}

// --- README ----------------------------------------------------------------------------------

const slug = (value) => value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

function themed(path, alt, width = "100%") {
	const size = width === "auto" ? `height="24"` : `width="${width}"`;
	return `<picture><source media="(prefers-color-scheme: dark)" srcset="${path}-dark.svg"><img src="${path}-light.svg" alt="${escape(alt)}" ${size}></picture>`;
}

// Two cards in each row. GitHub removes CSS, so the layout uses the width of each image only.
// The cards are written here, so that the two cards of a row get the same height.
function cardRows(cards, write) {
	const rows = [];
	for (let index = 0; index < cards.length; index += 2) {
		const row = cards.slice(index, index + 2);
		const height = Math.max(...row.map(({ spec }) => cardHeightFor(spec)));
		for (const { file, spec } of row) write(file, card(spec, height));
		const pair = row.map(({ url, file, alt }) => `<a href="${url}"><img src="${file}" alt="${escape(alt)}" width="49%"></a>`);
		rows.push(`<p>\n${pair.join("\n")}\n</p>`);
	}
	return rows.join("\n");
}

async function main() {
	const profile = JSON.parse(await readFile(join(root, "profile.json"), "utf8"));
	const data = await loadGitHubData(profile);
	const reposByName = new Map(data.repos.map((repo) => [repo.name, repo]));
	const files = new Map();
	const write = (path, content) => files.set(path, content);

	const owned = data.repos.filter((repo) => !repo.fork && repo.name !== profile.user);
	const exclude = new Set(profile.contributions.exclude);
	const pulls = data.pulls.filter((pull) => !exclude.has(pull.repo));
	const merged = pulls.filter((pull) => pull.state === "merged").length;
	const recent = owned.filter((repo) => !repo.archived).slice(0, 4);
	const stats = [
		["Public repos", String(owned.length)],
		["Stars", String(owned.reduce((sum, repo) => sum + repo.stars, 0))],
		["Merged upstream PRs", String(merged)],
	];
	write("assets/banner.svg", banner(profile, stats, recent));
	for (const link of profile.links) write(`assets/nav/link-${slug(link.label)}.svg`, navTab("", link.label, true));

	const allSections = [...profile.sections];
	const contributionIndex = allSections.findIndex((section) => section.id === "speaking");
	allSections.splice(contributionIndex === -1 ? allSections.length : contributionIndex, 0, { ...profile.contributions, contributions: true });

	allSections.forEach((section, index) => write(`assets/nav/${section.id}.svg`, navTab(String(index + 1).padStart(2, "0"), section.title)));

	const lines = [
		"<!-- This file is made by scripts/build-profile.mjs from profile.json. Do not edit it by hand. -->",
		"",
		`<a href="${profile.site}"><img src="assets/banner.svg" alt="${escape(`${profile.name} - ${profile.role}`)}" width="100%"></a>`,
		"",
		// One menu row: the buttons to other pages first (ex. Blog), then the section tabs.
		"<p>",
		...profile.links.map((link) => `<a href="${link.url}"><img src="assets/nav/link-${slug(link.label)}.svg" alt="${escape(link.label)}" height="32"></a>`),
		...allSections.map((section, index) => `<a href="#${section.id}"><img src="assets/nav/${section.id}.svg" alt="${escape(`${String(index + 1).padStart(2, "0")} ${section.title}`)}" height="32"></a>`),
		"</p>",
	];

	allSections.forEach((section, sectionIndex) => {
		const number = String(sectionIndex + 1).padStart(2, "0");
		const base = `assets/sections/${section.id}`;
		write(`${base}-dark.svg`, sectionHeading(number, section.title, section.text, dark));
		write(`${base}-light.svg`, sectionHeading(number, section.title, section.text, light));
		// The anchor is in its own paragraph above the spacing. On the same line as the heading image,
		// it sits at the bottom of the image, and a menu link then scrolls past the title. The spacing
		// above the heading (2 lines, 64 px) keeps the title clear of the 48 px sticky bar of the GitHub profile page.
		lines.push("", `<a name="${section.id}"></a>`, "", "<br>", "<br>", "", themed(base, `${number} ${section.title}`));

		if (section.contributions) {
			const byRepo = new Map();
			for (const pull of pulls) byRepo.set(pull.repo, [...(byRepo.get(pull.repo) ?? []), pull]);
			const count = (repoPulls, state) => repoPulls.filter((pull) => pull.state === state).length;
			// The projects with the most merged pull requests come first.
			const ranked = [...byRepo]
				.filter(([, repoPulls]) => count(repoPulls, "merged") + count(repoPulls, "open") > 0)
				.sort(([, a], [, b]) => count(b, "merged") - count(a, "merged") || count(b, "open") - count(a, "open"));
			const cards = ranked.slice(0, section.limit ?? ranked.length).map(([fullName, repoPulls]) => {
				const repo = data.upstream[fullName];
				const chips = [];
				if (count(repoPulls, "merged")) chips.push({ label: `${count(repoPulls, "merged")} merged`, strong: true });
				if (count(repoPulls, "open")) chips.push({ label: `${count(repoPulls, "open")} open` });
				const file = `assets/cards/upstream-${slug(fullName)}.svg`;
				const spec = {
					eyebrow: fullName.split("/")[0],
					title: fullName.split("/")[1],
					description: repo?.description ?? "",
					chips,
					meta: "",
				};
				return { url: `https://github.com/${fullName}/pulls?q=is%3Apr+author%3A${profile.user}`, file, spec, alt: `${fullName}: ${chips.map((item) => item.label).join(", ")} pull requests` };
			});
			lines.push("", cards.length ? cardRows(cards, write) : "<p>No pull requests yet.</p>");
			const search = `https://github.com/pulls?q=${encodeURIComponent(`is:pr author:${profile.user} -user:${profile.user}`)}`;
			const summary = `${merged} merged across ${ranked.length} projects`;
			write("assets/links/open-source-label-dark.svg", pageLabel(summary, dark));
			write("assets/links/open-source-label-light.svg", pageLabel(summary, light));
			write("assets/links/all-pull-requests.svg", linkChip("All pull requests"));
			lines.push("", `<p>${themed("assets/links/open-source-label", summary, "auto")} <a href="${search}"><img src="assets/links/all-pull-requests.svg" alt="All pull requests" height="24"></a></p>`);
			return;
		}

		for (const group of section.groups) {
			const groupBase = `assets/sections/${section.id}-${slug(group.title)}`;
			write(`${groupBase}-dark.svg`, groupHeading(group.title, group.repos.length, dark));
			write(`${groupBase}-light.svg`, groupHeading(group.title, group.repos.length, light));
			lines.push("", themed(groupBase, group.title));
			const cards = group.repos.map((entry) => {
				const repo = reposByName.get(entry.name);
				if (!repo) throw new Error(`profile.json names "${entry.name}", but it is not a public repository of ${profile.user}.`);
				const title = entry.title ?? repo.name;
				const description = entry.description ?? repo.description;
				const file = `assets/cards/${repo.name}.svg`;
				const spec = {
					eyebrow: entry.eyebrow ?? (repo.language || "Repository"),
					title,
					description,
					chips: (entry.tags ?? []).map((tag) => ({ label: tag, strong: true })),
					meta: [repo.stars ? `★ ${repo.stars}` : "", month(repo.pushedAt)].filter(Boolean).join("  ·  "),
				};
				return { url: repo.url, file, spec, alt: `${title}: ${description}` };
			});
			lines.push("", cardRows(cards, write));
		}

		if (section.also?.length) {
			write(`assets/links/${section.id}-also-dark.svg`, pageLabel("Also in this area", dark));
			write(`assets/links/${section.id}-also-light.svg`, pageLabel("Also in this area", light));
			const links = section.also.map((name) => {
				write(`assets/links/repo-${name}.svg`, linkChip(name));
				const url = reposByName.get(name)?.url ?? `https://github.com/${profile.user}/${name}`;
				return `<a href="${url}"><img src="assets/links/repo-${name}.svg" alt="${escape(name)}" height="24"></a>`;
			});
			lines.push("", `<p>${themed(`assets/links/${section.id}-also`, "Also in this area", "auto")} ${links.join(" ")}</p>`);
		}
	});

	// No build date in the README: the daily run then makes a commit only when the data changes.
	lines.push("");
	// Each image URL ends with a hash of the image (ex. ai.svg?v=3f9c2a1b). GitHub serves README images
	// through its image cache, which keeps an image by its URL. A new hash makes a new URL, so a changed
	// image shows at once, and an image that did not change keeps its URL and its cache.
	const readme = lines.join("\n").replace(/(src|srcset)="(assets\/[^"?]+\.svg)"/g, (match, attribute, path) => {
		const content = files.get(path);
		if (content === undefined) throw new Error(`README.md names ${path}, but the build did not write it.`);
		return `${attribute}="${path}?v=${createHash("sha256").update(content).digest("hex").slice(0, 8)}"`;
	});
	write("README.md", readme);

	// Remove the old images, so that a repository taken out of profile.json leaves no file.
	await rm(join(root, "assets"), { recursive: true, force: true });
	for (const [path, content] of files) {
		await mkdir(dirname(join(root, path)), { recursive: true });
		await writeFile(join(root, path), content);
	}
	console.log(`Wrote ${files.size} files.`);
}

await main();
