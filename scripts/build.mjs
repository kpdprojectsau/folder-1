import { cp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createProjectImages } from "./project-images.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const buildRoot = path.join(root, "dist");
const output = path.join(buildRoot, "client");
const siteUrl = "https://kpdprojects.com.au";

const escapeHtml = (value = "") =>
  String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");

const readJson = async (file) => JSON.parse(await readFile(file, "utf8"));
const categoriesData = await readJson(path.join(root, "content/categories.json"));
const trimTitle = text => text?.replace(/\.+\s*$/, "");
const categoryFiles = (categoriesData.categories || []).map(category => ({ ...category, name: trimTitle(category.name) }));
const projectFiles = (await readdir(path.join(root, "content/projects")))
  .filter((file) => file.endsWith(".json"))
  .sort();
const projects = await Promise.all(
  projectFiles.map((file) => readJson(path.join(root, "content/projects", file))),
);

const errors = [];
const slugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const categorySlugs = new Set();
const projectSlugs = new Set();

for (const category of categoryFiles) {
  if (!category.slug || !slugPattern.test(category.slug)) errors.push(`Invalid category slug: ${category.slug || "(missing)"}`);
  if (categorySlugs.has(category.slug)) errors.push(`Duplicate category slug: ${category.slug}`);
  categorySlugs.add(category.slug);
  if (!category.name) errors.push(`Category ${category.slug} is missing a name.`);
}

for (const project of projects) {
  if (!project.slug || !slugPattern.test(project.slug)) errors.push(`Invalid project slug: ${project.slug || "(missing)"}`);
  if (projectSlugs.has(project.slug)) errors.push(`Duplicate project slug: ${project.slug}`);
  projectSlugs.add(project.slug);
  if (!project.title) errors.push(`Project ${project.slug} is missing a title.`);
  if (!["draft", "published", "archived"].includes(project.status)) errors.push(`Project ${project.slug} has an invalid status.`);
  if (project.status !== "published") continue;
  if (!categorySlugs.has(project.primary_category)) errors.push(`Project ${project.slug} has an unknown primary category.`);
  for (const category of project.categories || []) {
    if (!categorySlugs.has(category)) errors.push(`Project ${project.slug} uses unknown category ${category}.`);
  }
  if (!project.cover_image || !project.cover_alt) errors.push(`Project ${project.slug} needs a cover image and alternative text.`);
  for (const image of project.gallery || []) {
    if (!image.image || !image.alt) errors.push(`Project ${project.slug} has a gallery image without descriptive alternative text.`);
  }
  for (const pair of project.before_after || []) {
    if (!pair.before_image || !pair.before_alt || !pair.after_image || !pair.after_alt) {
      errors.push(`Project ${project.slug} has an incomplete before-and-after pair.`);
    }
  }
}

if (errors.length) throw new Error(`Content validation failed:\n- ${errors.join("\n- ")}`);

const publishedProjects = projects
  .filter((project) => project.status === "published")
  .map((project) => ({
    ...project,
    title: trimTitle(project.title),
    categories: Array.from(new Set([project.primary_category, ...(project.categories || [])])),
  }))
  .sort((a, b) => (a.display_order ?? 999) - (b.display_order ?? 999) || a.title.localeCompare(b.title));

const usedCategorySlugs = new Set(publishedProjects.flatMap((project) => project.categories));
const visibleCategories = categoryFiles
  .filter((category) => category.visible !== false && usedCategorySlugs.has(category.slug))
  .sort((a, b) => (a.order ?? 999) - (b.order ?? 999) || a.name.localeCompare(b.name));
const categoryBySlug = new Map(categoryFiles.map((category) => [category.slug, category]));

// Category settings refer to published job slugs. Stale and draft references drop out.
const orderedJobs = new Map(visibleCategories.map(category => {
  const members = publishedProjects.filter(project => project.categories.includes(category.slug));
  const bySlug = new Map(members.map(job => [job.slug, job]));
  const slugs = new Set([category.primary_job, ...(category.job_order || []), ...bySlug.keys()]);
  return [category.slug, [...slugs].filter(slug => bySlug.has(slug)).map(slug => bySlug.get(slug))];
}));

const projectImages = createProjectImages({ root });
for (const project of publishedProjects) {
  const sources = [project.cover_image, ...(project.gallery || []).map((item) => item.image),
    ...(project.before_after || []).flatMap((pair) => [pair.before_image, pair.after_image])];
  try { await Promise.all(sources.map((src) => projectImages.prepare(src))); } catch (error) {
    throw new Error(`Photo processing failed for "${project.title}": ${error.message}`);
  }
}

const imageMarkup = async ({ src, alt, className = "", loading = "lazy", sizes = "(max-width: 760px) 100vw, 50vw", fetchPriority = "auto" }) => {
  const { variants, largest } = await projectImages.prepare(src);
  const fallback = variants.find((variant) => variant.width >= 800) || largest;
  const escapedSrc = escapeHtml(fallback.src);
  const srcset = ` srcset="${variants.map((variant) => `${escapeHtml(variant.src)} ${variant.width}w`).join(", ")}" sizes="${escapeHtml(sizes)}"`;
  const sizeAttributes = ` width="${largest.width}" height="${largest.height}"`;
  const priorityAttribute = fetchPriority !== "auto" ? ` fetchpriority="${fetchPriority}"` : "";
  const photoStyle = `--photo-ratio:${largest.width / largest.height};--photo-width:${largest.width}px;aspect-ratio:${largest.width}/${largest.height}`;
  return `<img${className ? ` class="${escapeHtml(className)}"` : ""} src="${escapedSrc}"${srcset}${sizeAttributes} style="${photoStyle}" alt="${escapeHtml(alt)}" loading="${loading}" decoding="async"${priorityAttribute}>`;
};

const categoryName = (slug) => categoryBySlug.get(slug)?.name || slug;
const projectUrl = (project) => `/projects/${project.slug}/`;

const renderHeader = () => `
  <a class="skip-link" href="#main">Skip to content</a>
  <header class="studio-nav">
    <a class="enquire explore-work" href="/projects/">Explore Our Work</a><a class="wordmark" href="/" aria-label="KPD Projects home"><img src="/assets/kpd-night.webp" width="420" height="429" alt=""><span>KPD PROJECTS</span></a><a class="enquire" href="/enquiry/">Enquire</a>
  </header>`;

const reviewedProjects = publishedProjects.filter(project => project.review?.quote?.trim());

const renderFooter = () => `
  <footer class="studio-footer">
    <a class="footer-lockup" href="/" aria-label="KPD Projects home"><img src="/assets/kpd-day.webp" width="420" height="429" alt=""><span>KPD Projects</span></a>
    <div class="footer-links">
      <nav class="footer-nav" aria-label="Footer"><a href="/projects/">Projects</a>${reviewedProjects.length ? '<a href="/#reviews">Reviews</a>' : ""}<a href="/enquiry/">Enquiry</a><a href="/privacy/">Privacy</a><a href="/terms/">Website terms</a></nav>
      <nav class="footer-socials" aria-label="Social media">
        <a href="https://www.tiktok.com/@kpd.projects" aria-label="TikTok @kpd.projects"><img src="/assets/tiktok.svg?v=colour" alt="" width="44" height="44"> <span>@kpd.projects</span></a>
        <a href="https://www.instagram.com/kpd.projects/" aria-label="Instagram @kpd.projects"><img src="/assets/instagram.svg?v=colour" alt="" width="44" height="44"> <span>@kpd.projects</span></a>
      </nav>
    </div>
  </footer>`;

const renderDocument = ({ title, description, body, canonical, image = "", bodyClass = "", extraScript = "" }) => {
  const absoluteCanonical = `${siteUrl}${canonical}`;
  const socialImage = image ? `${siteUrl}${image}` : `${siteUrl}/assets/kpd-projects-hero.png`;
  return `<!doctype html>
<html lang="en-AU">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
    <title>${escapeHtml(title)}</title>
    <meta name="description" content="${escapeHtml(description)}">
    <meta name="theme-color" content="#071528">
    <link rel="canonical" href="${escapeHtml(absoluteCanonical)}">
    <meta property="og:title" content="${escapeHtml(title)}">
    <meta property="og:description" content="${escapeHtml(description)}">
    <meta property="og:type" content="website">
    <meta property="og:url" content="${escapeHtml(absoluteCanonical)}">
    <meta property="og:image" content="${escapeHtml(socialImage)}">
    <meta name="twitter:card" content="summary_large_image">
    <meta name="twitter:title" content="${escapeHtml(title)}">
    <meta name="twitter:description" content="${escapeHtml(description)}">
    <meta name="twitter:image" content="${escapeHtml(socialImage)}">
    <link rel="icon" href="/assets/kpd-night.webp">
    <link rel="stylesheet" href="/styles.css?v=reviews1">
    <script src="/script.js?v=portfolio2" defer></script>${extraScript ? `\n    <script src="${extraScript}?v=portfolio2" defer></script>` : ""}
  </head>
  <body${bodyClass ? ` class="${escapeHtml(bodyClass)}"` : ""}>
    ${renderHeader()}
    ${body}
    ${renderFooter()}
  </body>
</html>\n`;
};

const renderCategoryLinks = () => visibleCategories.map((category) => {
  const count = publishedProjects.filter((project) => project.categories.includes(category.slug)).length;
  return `<a class="category-link-card" href="/projects/?category=${encodeURIComponent(category.slug)}">
    <span>${escapeHtml(String(count).padStart(2, "0"))} project${count === 1 ? "" : "s"}</span>
    <h3>${escapeHtml(category.name)}</h3>
    <p>${escapeHtml(category.description || "Browse completed work in this category.")}</p>
    <strong>View projects <span aria-hidden="true">→</span></strong>
  </a>`;
}).join("\n");

const renderProjectCard = async (project) => {
  const image = await imageMarkup({ src: project.cover_image, alt: project.cover_alt, className: "project-card-image", sizes: "(max-width: 760px) 100vw, 33vw" });
  const categoryLabels = project.categories.map((slug) => categoryName(slug));
  return `<article class="project-card" data-project-card data-slug="${escapeHtml(project.slug)}" data-categories="${escapeHtml(project.categories.join(" "))}">
    <a class="project-card-media" data-project-link href="${projectUrl(project)}" aria-label="View ${escapeHtml(project.title)}">${image}</a>
    <div class="project-card-copy">
      <p class="project-kicker">${escapeHtml(categoryName(project.primary_category))} · ${escapeHtml(project.location)}</p>
      <h3><a data-project-link href="${projectUrl(project)}">${escapeHtml(project.title)}</a></h3>
      <p>${escapeHtml(project.summary)}</p>
      <div class="project-card-footer">
        <span class="sr-only">Categories: ${escapeHtml(categoryLabels.join(", "))}</span>
        <a data-project-link href="${projectUrl(project)}">View project <span aria-hidden="true">→</span></a>
      </div>
    </div>
  </article>`;
};

const allProjectCards = (await Promise.all(publishedProjects.map(renderProjectCard))).join("");

const quoteBanner = (id = "") => `<section class="project-cta quote-banner"${id ? ` id="${id}"` : ""}><div class="section-inner"><div><p class="eyebrow">From concept to completion</p><h2>Transform your space with KPD</h2></div><a class="button" href="/enquiry/">Request a quote</a></div></section>`;

const carousel = (cards, id, label, railClass) => {
  const arrow = (direction, step, symbol) => `<button class="rail-arrow" type="button" data-step="${step}" aria-controls="${id}" aria-label="${direction} job in ${escapeHtml(label)}"><span aria-hidden="true">${symbol}</span></button>`;
  return `<div class="job-carousel"><div id="${id}" class="${railClass}" role="region" aria-label="${escapeHtml(label)}" tabindex="0">${cards.join("")}</div>${cards.length > 1 ? arrow("Previous", -1, "‹") + arrow("Next", 1, "›") : ""}</div>`;
};
const album = async (category, title) => {
  const jobs = orderedJobs.get(category) || [];
  if (!jobs.length) return "";
  const cards = await Promise.all(jobs.map(async project => `<article class="album-card${project === jobs[0] ? " category-lead" : ""}">
    <a href="${projectUrl(project)}">${await imageMarkup({src: project.cover_image, alt: project.cover_alt, sizes: "(max-width: 720px) 77vw, 70vw"})}
    <small>${project === jobs[0] ? "Featured project · " : ""}${escapeHtml(project.location)}</small><h3>${escapeHtml(project.title)}</h3></a>
    <p>${escapeHtml(project.summary)}</p></article>`));
  return `<section class="album"><div class="album-heading"><h2>${escapeHtml(title)}</h2><a href="/projects/?category=${category}">View category</a></div>${carousel(cards, `jobs-${category}`, title, "photo-rail")}</section>`;
};
const firstCategory = visibleCategories[0];
const firstSnapshot = orderedJobs.get(firstCategory?.slug)?.[0];
const snapshotJobs = firstSnapshot ? [firstSnapshot, ...publishedProjects.filter(job => job !== firstSnapshot)] : publishedProjects;
const snapshots = await Promise.all(snapshotJobs.map(async project => `<a href="${projectUrl(project)}">${await imageMarkup({src: project.cover_image, alt:project.cover_alt, sizes:"240px"})}<span>${escapeHtml(project.location)}</span></a>`));
const renderReview = ({ name, quote, rating }) => {
  const score = Number(rating);
  const stars = Number.isInteger(score) && score >= 1 && score <= 5
    ? `<span class="client-stars" role="img" aria-label="${score} out of 5 stars">${"★".repeat(score)}${"☆".repeat(5 - score)}</span>` : "";
  return `<blockquote><p>“${escapeHtml(quote.trim())}”</p></blockquote>
      <div class="client-review-credit">${name?.trim() ? `<strong>${escapeHtml(name.trim())}</strong>` : ""}${stars}</div>`;
};
const reviewTiles = await Promise.all(reviewedProjects.map(async project => {
  const cover = await imageMarkup({ src: project.cover_image, alt: project.cover_alt, sizes: "(max-width: 780px) 92vw, 48vw" });
  return `<article class="client-review">
    <div class="client-review-image">${cover}</div>
    <div class="client-review-copy">
      <a href="${projectUrl(project)}">${escapeHtml(project.title)}</a>
      ${renderReview(project.review)}
    </div>
  </article>`;
}));
const reviewsSection = reviewTiles.length ? `<section class="client-reviews" id="reviews" aria-labelledby="reviews-title">
  <h2 id="reviews-title">What our clients say</h2>
  <div class="review-collage">${reviewTiles.join("")}</div>
</section>` : "";
const homeBody = `<main id="main"><section class="studio-hero"><img src="/assets/kpd-projects-hero.jpg" alt="Sydney property improvement work" fetchpriority="high"><div class="hero-type"><h1><span>Sydney</span> <span>Property</span> <span>Improvements</span></h1></div></section>
  <div id="albums">${(await Promise.all(visibleCategories.map(category => album(category.slug, category.name)))).join("")}</div>
  <section class="snapshots"><h2>From our job sites</h2>${carousel(snapshots, "job-sites", "From our job sites", "snapshot-rail")}</section>
  ${reviewsSection}
  ${quoteBanner("contact")}</main>`;
const quoteSelect = (name, label, options, required = true, placeholder = "Select one") => `<label for="enquiry-${name}">
    <span class="quote-label">${label}<small aria-hidden="true">${required ? "Required" : "Optional"}</small></span>
    <select id="enquiry-${name}" name="${name}" ${required ? "required" : ""}>
      <option value="">${placeholder}</option>
      ${options.map(option => `<option>${escapeHtml(option)}</option>`).join("")}
    </select>
  </label>`;

const enquiryBody = `
  <main class="studio-enquiry" id="main">
    <div class="enquiry-intro">
      <p class="eyebrow">Get a quote</p>
      <h1>Tell us about the job</h1>
      <p>Share a few details about the work you need. If you have photos, email them to help us understand the job.</p>
      <a href="mailto:kpdprojectsau@gmail.com">kpdprojectsau@gmail.com</a>
    </div>
    <form class="enquiry-form" id="quote-enquiry" method="post" autocomplete="on">
      <input type="hidden" name="form_type" value="quote"><input type="hidden" name="source" value="KPD Projects Website">
      <label for="enquiry-name"><span class="quote-label">Name<small aria-hidden="true">Required</small></span><input id="enquiry-name" name="name" type="text" autocomplete="name" required maxlength="100"></label>
      <label for="enquiry-phone"><span class="quote-label">Phone number</span><input id="enquiry-phone" name="phone" type="tel" autocomplete="tel" aria-describedby="reply-help"></label>
      <label for="enquiry-email"><span class="quote-label">Email</span><input id="enquiry-email" name="email" type="email" autocomplete="email" aria-describedby="reply-help" required></label>
      <label for="enquiry-suburb"><span class="quote-label">Suburb<small aria-hidden="true">Required</small></span><input id="enquiry-suburb" name="suburb" type="text" autocomplete="address-level2" required maxlength="100"></label>
      ${quoteSelect("property_type", "Property type", ["House", "Apartment or unit", "Commercial property", "Other"])}
      ${quoteSelect("job_type", "Job type", ["Renovations & Improvements", "Outdoor Works", "Property Maintenance", "Pre-Sale & Rental Property Fix-Ups", "Small Projects & Odd Jobs", "Commercial Demolition", "Other"])}
      <label class="enquiry-wide" for="enquiry-description">
        <span class="quote-label">Brief job description<small aria-hidden="true">Required</small></span>
        <textarea id="enquiry-description" name="brief_description" required maxlength="2000" rows="5"></textarea>
      </label>
      ${quoteSelect("preferred_timeframe", "Preferred timeframe", ["As soon as practical", "Next 2–4 weeks", "Next 1–3 months", "Flexible timing"])}
      ${quoteSelect("urgency", "Urgency", ["Urgent safety or access issue", "Time-sensitive", "Routine", "Just planning"], false)}
      ${quoteSelect("budget_range", "Budget range", ["Under $1,000", "$1,000–$5,000", "$5,000–$15,000", "$15,000+", "Unsure"], false, "No budget selected")}
      <label for="reply-method">
        <span class="quote-label">Preferred contact method</span>
        <select id="reply-method" name="preferred_contact_method" aria-describedby="reply-help">
          <option value="email">Email</option><option value="phone">Phone</option><option value="text">Text</option>
        </select>
        <small id="reply-help">Only the contact detail for your chosen reply method is required.</small>
      </label>
      <div class="enquiry-wide enquiry-photos">
        <p class="quote-label"><strong>Photos</strong><small>Optional</small></p>
        <p>Email photos separately so we can see what needs doing.</p>
        <a href="mailto:kpdprojectsau@gmail.com?subject=Project%20enquiry%20photos">Email photos</a>
      </div>
      <button class="enquiry-wide ink-button" type="submit" id="quote-submit" disabled>Request a quote</button>
      <p class="enquiry-wide">We use these details to assess your job and reply. We record enquiries in Google Sheets and receive an email copy. <a href="/privacy/">Privacy</a></p>
      <output class="enquiry-wide" role="status"></output>
    </form>
  </main>`;

const previewPages = {
  privacy: ["Privacy", "<p>When you ask for a quote, we use your name, contact details, preferred reply method, suburb and job details to assess the work, prepare a quote and follow up. Timing, urgency and budget help us plan. Photos you email arrive separately in our inbox.</p><p>Google Apps Script sends your form details to our Quote Enquiries spreadsheet in Google Sheets and our business email. Google may process information outside Australia. We use these records to handle enquiries, manage jobs and meet applicable record-keeping obligations.</p><h2>When you browse</h2><p>GitHub Pages hosts our public site and logs IP addresses for security. Your browser can retain portfolio navigation and a submission timestamp in tab storage. Autofill is managed by your browser. Our social links take you to Instagram or TikTok when you select them.</p><h2>Contact us</h2><p>To ask for access, a correction or deletion, or to raise a privacy concern, email us at <a href='mailto:kpdprojectsau@gmail.com'>kpdprojectsau@gmail.com</a>.</p>"],
  terms: ["Website terms", "<p>We share examples of our completed work here. Project photographs and written material belong to their respective rights holders. Please contact us before reusing them.</p><p>An enquiry starts a discussion. We agree the scope, price and schedule with you separately. Your rights under Australian Consumer Law are preserved.</p>"]
};

const portfolioFilters = [
  `<button type="button" class="filter-button is-active" data-filter="all" aria-pressed="true">All projects <span>${publishedProjects.length}</span></button>`,
  ...visibleCategories.map((category) => {
    const count = publishedProjects.filter((project) => project.categories.includes(category.slug)).length;
    return `<button type="button" class="filter-button" data-filter="${escapeHtml(category.slug)}" data-order="${escapeHtml(orderedJobs.get(category.slug).map(job => job.slug).join(" "))}" data-lead="${escapeHtml(orderedJobs.get(category.slug)[0].slug)}" aria-pressed="false">${escapeHtml(category.name)} <span>${count}</span></button>`;
  }),
].join("\n");

const portfolioBody = `
  <main id="main">
    <section class="inner-hero portfolio-hero" aria-labelledby="portfolio-title">
      <div class="section-inner">
        <p class="eyebrow">Completed work</p>
        <h1 id="portfolio-title">Our completed projects</h1>
        <p>See how we’ve repaired, built and improved properties across Sydney. Choose a service to explore our work.</p>
      </div>
    </section>
    <section class="section portfolio-listing" aria-labelledby="portfolio-list-title">
      <div class="section-inner">
        <h2 class="sr-only" id="portfolio-list-title">All completed projects</h2>
        <div class="project-filters" role="group" aria-label="Filter projects by category">${portfolioFilters}</div>
        <p class="filter-status" data-filter-status aria-live="polite">Showing all ${publishedProjects.length} projects</p>
        <div class="project-card-grid" data-project-grid data-page-size="6" data-masonry>${allProjectCards}</div>
        <div class="load-more-wrap"><button class="button button-dark" type="button" data-load-more hidden>Load more projects</button></div>
        <p class="empty-state" data-empty-state hidden>No published projects are available in this category yet.</p>
      </div>
    </section>
    ${quoteBanner()}
  </main>`;

const renderBeforeAfter = async (pair, index) => {
  const before = await imageMarkup({ src: pair.before_image, alt: pair.before_alt, className: "comparison-image comparison-before", sizes: "(max-width: 760px) calc(100vw - 48px), 760px" });
  const after = await imageMarkup({ src: pair.after_image, alt: pair.after_alt, className: "comparison-image comparison-after", sizes: "(max-width: 760px) calc(100vw - 48px), 760px" });
  const label = pair.label || `Comparison ${index + 1}`;
  return `<figure class="detail-comparison"><div class="comparison" data-comparison style="--position: 50%"><div class="comparison-frame">${before}${after}<span class="comparison-label comparison-label-before">${escapeHtml(pair.before_caption || "Before")}</span><span class="comparison-label comparison-label-after">${escapeHtml(pair.after_caption || "After")}</span><span class="comparison-divider" aria-hidden="true"><span>↔</span></span><input class="comparison-range" type="range" min="0" max="100" value="50" step="1" aria-label="Compare before and after photos for ${escapeHtml(label)}" aria-valuetext="50% before and 50% after visible"></div></div><figcaption>${escapeHtml(label)}</figcaption></figure>`;
};

const renderProjectPage = async (project) => {
  const primary = categoryBySlug.get(project.primary_category);
  const cover = await imageMarkup({ src: project.cover_image, alt: project.cover_alt, className: "project-detail-cover", loading: "eager", sizes: "(max-width: 760px) 100vw, 1180px", fetchPriority: "high" });
  const facts = [
    project.location ? ["Location", project.location] : null,
    primary ? ["Primary category", primary.name] : null,
    project.completion_date ? ["Completed", new Intl.DateTimeFormat("en-AU", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${project.completion_date}T00:00:00Z`))] : null,
  ].filter(Boolean).map(([term, value]) => `<div><dt>${escapeHtml(term)}</dt><dd>${escapeHtml(value)}</dd></div>`).join("");
  const scope = (project.scope || []).length ? `<section class="project-scope" aria-labelledby="scope-title"><p class="eyebrow">Scope of work</p><h2 id="scope-title">What we changed</h2><ul>${project.scope.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}</ul></section>` : "";
  const comparisons = (await Promise.all((project.before_after || []).map(renderBeforeAfter))).join("");
  const comparisonSection = comparisons ? `<section class="detail-section" aria-labelledby="comparison-title"><div class="section-heading"><p class="eyebrow">Before &amp; after</p><h2 id="comparison-title">See the change</h2><p>Drag the handle or use the arrow keys to compare the project stages.</p></div><div class="detail-comparison-grid">${comparisons}</div></section>` : "";
  const galleryItems = await Promise.all((project.gallery || []).map(async (item, index) => {
    const label = item.caption || item.alt;
    const fullImage = (await projectImages.prepare(item.image)).largest.src;
    return `<figure><button class="gallery-trigger" type="button" data-gallery-index="${index}" data-gallery-src="${escapeHtml(fullImage)}" data-gallery-alt="${escapeHtml(item.alt)}" data-gallery-caption="${escapeHtml(item.caption || "")}" aria-label="Enlarge photo: ${escapeHtml(label)}">${await imageMarkup({ src: item.image, alt: item.alt, sizes: "(max-width: 700px) calc(100vw - 28px), (max-width: 980px) 50vw, 33vw" })}<span class="gallery-zoom" aria-hidden="true">View photo</span></button>${item.caption ? `<figcaption>${escapeHtml(item.caption)}</figcaption>` : ""}</figure>`;
  }));
  const galleryDialog = galleryItems.length ? `<dialog class="gallery-lightbox" data-gallery-dialog aria-labelledby="gallery-dialog-title"><div class="gallery-lightbox-shell"><header><p id="gallery-dialog-title" data-gallery-count aria-live="polite">Project photo</p><button class="gallery-close" type="button" data-gallery-close aria-label="Close enlarged photo">Close <span aria-hidden="true">×</span></button></header><div class="gallery-lightbox-stage" data-gallery-stage><button class="gallery-nav gallery-previous" type="button" data-gallery-previous aria-label="Previous photo"><span aria-hidden="true">←</span></button><figure><p class="gallery-status" data-gallery-status role="status" hidden></p><img data-gallery-full alt=""><figcaption data-gallery-full-caption></figcaption></figure><button class="gallery-nav gallery-next" type="button" data-gallery-next aria-label="Next photo"><span aria-hidden="true">→</span></button></div></div></dialog>` : "";
  const gallery = galleryItems.length ? `<section class="detail-section" aria-labelledby="gallery-title"><div class="section-heading"><p class="eyebrow">Project gallery</p><h2 id="gallery-title">Our photos from the job</h2><p>Tap any photo to view it larger.</p></div><div class="detail-gallery" data-masonry>${galleryItems.join("")}</div></section>${galleryDialog}` : "";
  const body = `
    <main id="main">
      <article class="project-detail">
        <header class="project-detail-header" data-primary-category="${escapeHtml(project.primary_category)}" data-primary-category-name="${escapeHtml(categoryName(project.primary_category))}"><div class="section-inner"><a class="project-back" data-project-back href="/projects/?category=${encodeURIComponent(project.primary_category)}"><span aria-hidden="true">←</span> Back to ${escapeHtml(categoryName(project.primary_category))} projects</a><nav class="breadcrumbs" aria-label="Breadcrumb"><a href="/">Home</a><span aria-hidden="true">/</span><a href="/projects/">Projects</a><span aria-hidden="true">/</span><span aria-current="page">${escapeHtml(project.title)}</span></nav><p class="project-kicker">${escapeHtml(categoryName(project.primary_category))}</p><h1>${escapeHtml(project.title)}</h1><p class="project-detail-summary">${escapeHtml(project.summary)}</p><dl class="project-detail-facts">${facts}</dl></div></header>
        <figure class="project-cover">${cover}${project.cover_caption ? `<figcaption>${escapeHtml(project.cover_caption)}</figcaption>` : ""}</figure>
        <div class="section-inner project-detail-body">
          <div class="project-intro"><div><p class="eyebrow">The project</p><h2>How we approached the job</h2></div><p>${escapeHtml(project.description || project.summary)}</p></div>
          ${scope}
          ${comparisonSection}
          ${project.review?.quote?.trim() ? `<section class="detail-section" aria-labelledby="customer-review-title"><div class="section-heading"><h2 id="customer-review-title">Customer review</h2></div>${renderReview(project.review)}</section>` : ""}
          ${gallery}

        </div>
      </article>
      <section class="project-cta"><div class="section-inner"><div><p class="eyebrow">Have a similar job?</p><h2>Tell us what you need</h2></div><a class="button button-primary" href="/enquiry/">Request a quote</a></div></section>
    </main>`;
  return renderDocument({
    title: `${project.title} | KPD Projects`,
    description: project.summary,
    canonical: projectUrl(project),
    image: (await projectImages.prepare(project.cover_image)).largest.src,
    body,
    bodyClass: "inner-page",
  });
};

await rm(buildRoot, { recursive: true, force: true });
await mkdir(output, { recursive: true });

await mkdir(path.join(output, "assets"), { recursive:true });
for (const name of ["kpd-projects-hero.jpg","kpd-projects-hero.png","kpd-logo-dark.jpeg","kpd-logo-light.jpeg","kpd-day.webp","kpd-night.webp","tiktok.svg","instagram.svg"]) {
  await cp(path.join(root, "assets", name), path.join(output, "assets", name));
}
const copyTargets = [ "admin", "styles.css", "script.js", "portfolio.js", "thanks.html", "review-thank-you.html", "CNAME", ".nojekyll"];
for (const target of copyTargets) await cp(path.join(root, target), path.join(output, target), { recursive: true });

await writeFile(path.join(output, "index.html"), renderDocument({
  title: "KPD Projects | Renovation & Property Maintenance Sydney",
  description: "We provide renovation, repair and property maintenance work across Sydney's North Shore.",
  canonical: "/",
  body: homeBody,
}));

await mkdir(path.join(output, "enquiry"), { recursive: true });
await writeFile(path.join(output, "enquiry/index.html"), renderDocument({
  title: "Project enquiry | KPD Projects",
  description: "Tell us about the work you need and how you’d like us to reply.",
  canonical: "/enquiry/",
  body: enquiryBody,
}));

for (const [route, [title, content]] of Object.entries(previewPages)) {
  await mkdir(path.join(output, route), {recursive:true});
  await writeFile(path.join(output, route, "index.html"), renderDocument({ title: title + " | KPD Projects", description:title, canonical:"/"+route+"/", body:`<main class="paper-page" id="main"><h1>${title}</h1>${content}</main>` }));
}
await mkdir(path.join(output, "projects"), { recursive: true });
await writeFile(path.join(output, "projects/index.html"), renderDocument({
  title: "Completed Projects | KPD Projects Sydney",
  description: "Explore our completed work by category, including outdoor works, tiling and commercial projects around Sydney.",
  canonical: "/projects/",
  body: portfolioBody,
  bodyClass: "inner-page",
  extraScript: "/portfolio.js",
}));

for (const project of publishedProjects) {
  const directory = path.join(output, "projects", project.slug);
  await mkdir(directory, { recursive: true });
  await writeFile(path.join(directory, "index.html"), await renderProjectPage(project));
  for (const oldPath of project.redirect_from || []) {
    const cleanPath = String(oldPath).replace(/^\/+|\/+$/g, "");
    if (!cleanPath) continue;
    const redirectDirectory = path.join(output, cleanPath);
    await mkdir(redirectDirectory, { recursive: true });
    await writeFile(path.join(redirectDirectory, "index.html"), `<!doctype html><html lang="en-AU"><head><meta charset="utf-8"><meta name="robots" content="noindex"><meta http-equiv="refresh" content="0; url=${projectUrl(project)}"><link rel="canonical" href="${siteUrl}${projectUrl(project)}"><title>Redirecting…</title></head><body><p><a href="${projectUrl(project)}">Continue to ${escapeHtml(project.title)}</a></p></body></html>`);
  }
}

const sitemapUrls = ["/", "/projects/", ...publishedProjects.map(projectUrl)];
await writeFile(path.join(output, "sitemap.xml"), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${sitemapUrls.map((url) => `\n  <url><loc>${siteUrl}${url}</loc></url>`).join("")}\n</urlset>\n`);

await mkdir(path.join(buildRoot, "server"), { recursive: true });
await cp(path.join(root, "worker/index.js"), path.join(buildRoot, "server/index.js"));

const imageCount = await projectImages.writeTo(output);
console.log(`Built ${publishedProjects.length} published projects across ${visibleCategories.length} visible categories with ${imageCount} optimised photo variants.`);
