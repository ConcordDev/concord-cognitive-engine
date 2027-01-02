import fs from "node:fs";
import path from "node:path";

const CONFIG_FILES = ["brand.json", "data.json", "media.json", "catalog.json", "agent.json"];
const PUBLIC_ASSETS = ["site.css", "site.js"];

const json = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
const html = (value) => String(value ?? "").replace(/[&<>"']/g, (character) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;",
})[character]);
const attr = (value) => html(value).replace(/`/g, "&#96;");
const paragraphs = (values = []) => values.map((value) => `<p>${html(value)}</p>`).join("\n");

function assertText(value, label) {
  if (typeof value !== "string" || !value.trim()) throw new Error(`${label} must be a non-empty string`);
}

function httpsUrl(value, label) {
  assertText(value, label);
  const parsed = new URL(value);
  if (parsed.protocol !== "https:" || parsed.username || parsed.password) throw new Error(`${label} must be an https URL`);
  return parsed.toString();
}

function safeAsset(value, label) {
  assertText(value, label);
  if (!/^assets\/[a-z0-9][a-z0-9._/-]*$/i.test(value) || value.includes("..")) throw new Error(`${label} must stay in assets/`);
}

function validate(config) {
  assertText(config.data.domain, "data.domain");
  if (!/^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z][a-z0-9-]+$/i.test(config.data.domain)) {
    throw new Error("data.domain is not a web address");
  }
  assertText(config.brand.name, "brand.name");
  assertText(config.data.headline, "data.headline");
  assertText(config.agent.shop_slug, "agent.shop_slug");
  if (!/^[a-z0-9][a-z0-9-]{0,79}$/.test(config.agent.shop_slug)) throw new Error("agent.shop_slug is invalid");
  httpsUrl(config.agent.embed_url, "agent.embed_url");
  if (new URL(config.agent.embed_url).origin !== "https://concord-os.org") throw new Error("agent.embed_url must use the Concord origin");
  httpsUrl(config.data.booking_url, "data.booking_url");
  if (config.data.booking_url !== config.agent.booking_url) throw new Error("data and agent booking URLs must match");
  if (typeof config.agent.web_booking_enabled !== "boolean") throw new Error("agent.web_booking_enabled must be a boolean");
  if (config.agent.stripe_connect_onboarding_path !== "/api/stripe/connect/onboard") {
    throw new Error("agent.stripe_connect_onboarding_path must use the existing onboarding route");
  }
  if (!config.agent.allowed_websites?.includes(config.data.domain)) {
    throw new Error("agent.allowed_websites must include data.domain");
  }
  if (JSON.stringify(config.agent.grounding_sources) !== JSON.stringify(["services", "prices", "policies", "booking_rules"])) {
    throw new Error("agent.grounding_sources must name only saved business rows");
  }
  safeAsset(config.media.hero.src, "media.hero.src");
  safeAsset(config.media.viewer.src, "media.viewer.src");
  for (const font of Object.values(config.brand.fonts || {})) {
    if (/[{};]/.test(String(font))) throw new Error("brand fonts cannot contain CSS declarations");
  }
  if (!Array.isArray(config.catalog.items) || !config.catalog.items.length) throw new Error("catalog.items is empty");
  for (const item of config.catalog.items) {
    assertText(item.name, "catalog item name");
    assertText(item.price, "catalog item price");
  }
  return config;
}

export function loadClientConfig(root, client) {
  if (!/^[a-z0-9-]+$/.test(client)) throw new Error("client name contains unsupported characters");
  const dir = path.join(root, "clients", client);
  const config = Object.fromEntries(CONFIG_FILES.map((file) => [file.replace(".json", ""), json(path.join(dir, file))]));
  return validate(config);
}

export function listClients(root) {
  return fs.readdirSync(path.join(root, "clients"), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
}

const catalog = (items) => items.map((item) => `
<article class="catalog-card">
  <div class="catalog-number" aria-hidden="true">${attr(item.index)}</div>
  <div>
    <h3>${html(item.name)}</h3>
    <p>${html(item.description)}</p>
  </div>
  <strong>${html(item.price)}</strong>
</article>`).join("\n");

const services = (items) => items.map((item) => `
<li><span>${html(item.name)}</span><strong>${html(item.price)}</strong></li>`).join("\n");

function indexHtml(root, config) {
  const template = fs.readFileSync(path.join(root, "template", "index.html"), "utf8");
  const booking = config.data.booking_url;
  const viewerDisabled = config.media.viewer.enabled === false;
  const replacements = {
    BUSINESS_NAME: config.brand.name,
    PAGE_TITLE: config.data.page_title,
    DESCRIPTION: config.data.description,
    DOMAIN: config.data.domain,
    KICKER: config.data.kicker,
    HEADLINE: config.data.headline,
    INTRO: config.data.intro,
    ABOUT_TITLE: config.data.about_title,
    ABOUT: paragraphs(config.data.about),
    HERO_SRC: config.media.hero.src,
    HERO_ALT: config.media.hero.alt,
    VIEWER_SRC: config.media.viewer.src,
    VIEWER_ALT: config.media.viewer.alt,
    VIEWER_CAPTION: config.media.viewer.caption,
    VIEWER_HIDDEN: viewerDisabled ? "hidden" : "",
    CATALOG: catalog(config.catalog.items),
    SERVICES: services(config.data.services),
    BOOKING_URL: booking,
    PHONE: config.data.contact.phone,
    PHONE_HREF: config.data.contact.phone.replace(/[^+0-9]/g, ""),
    EMAIL: config.data.contact.email,
    ADDRESS: config.data.contact.address,
    HOURS: config.data.contact.hours,
    AGENT_EMBED_URL: config.agent.embed_url,
    AGENT_SLUG: config.agent.shop_slug,
    AGENT_COLOR: config.brand.colors.accent,
    AGENT_LANGUAGE: config.agent.language,
    AGENT_SIDE: config.agent.side,
  };
  const markup = new Set(["ABOUT", "CATALOG", "SERVICES"]);
  return Object.entries(replacements).reduce((page, [key, value]) =>
    page.replaceAll(`{{${key}}}`, markup.has(key) ? String(value) : attr(value)), template);
}

function brandCss(config) {
  const { accent, accent_dark: dark, ink, paper, soft } = config.brand.colors;
  const fonts = config.brand.fonts;
  for (const color of [accent, dark, ink, paper, soft]) {
    if (!/^#[0-9a-f]{6}$/i.test(color)) throw new Error("brand colors must be six-digit hex values");
  }
  return `:root {
  --accent: ${accent};
  --accent-dark: ${dark};
  --ink: ${ink};
  --paper: ${paper};
  --soft: ${soft};
  --display-font: ${fonts.display};
  --body-font: ${fonts.body};
}
`;
}

export function buildClient(root, client, output) {
  const config = loadClientConfig(root, client);
  const resolvedRoot = path.resolve(root);
  const resolvedOutput = path.resolve(output);
  if (resolvedOutput === resolvedRoot || !resolvedOutput.startsWith(`${resolvedRoot}${path.sep}`)) {
    throw new Error("output must be inside deploy/client-sites");
  }
  fs.rmSync(resolvedOutput, { recursive: true, force: true });
  fs.mkdirSync(resolvedOutput, { recursive: true });
  for (const asset of [config.media.hero.src, config.media.viewer.src]) {
    if (!fs.existsSync(path.join(root, "template", asset))) throw new Error(`${asset} does not exist in the template`);
  }
  for (const file of PUBLIC_ASSETS) fs.copyFileSync(path.join(root, "template", file), path.join(resolvedOutput, file));
  fs.writeFileSync(path.join(resolvedOutput, "brand.css"), brandCss(config));
  fs.writeFileSync(path.join(resolvedOutput, "index.html"), indexHtml(root, config));
  fs.cpSync(path.join(root, "template", "assets"), path.join(resolvedOutput, "assets"), { recursive: true });
  return resolvedOutput;
}

export function buildAllClients(root, output) {
  return listClients(root).map((client) => {
    buildClient(root, client, path.join(output, client));
    return client;
  });
}
