import fs from "node:fs";
import path from "node:path";
import { getPage, createFacebookWorkerPage, createFacebookStatsWorkerPage } from "./browser.js";
const CREATE_URL = "https://www.facebook.com/marketplace/create/item";
const SELLING_URL = "https://www.facebook.com/marketplace/you/selling";
const IMAGE_EXT = new Set([".jpg", ".jpeg", ".png", ".webp", ".gif"]);
const UNGROUPED_HINT = "These photos are not sorted into items yet. Read them in the order given: " +
    "photos of the same item are almost always consecutive, since that is the " +
    "order they were taken in. Decide where one item ends and the next begins, " +
    "confirm the grouping with the seller, then call create_listing once per " +
    "item passing that item's photo paths in `photos`. A large jump in " +
    "secondsAfterPrevious, in either direction, marks a break between batches " +
    "and often a new item. Timestamps are only a hint though: copying a folder " +
    "resets them all to the same second. The images decide.";
function collect(dir) {
    return fs
        .readdirSync(dir)
        .filter((f) => IMAGE_EXT.has(path.extname(f).toLowerCase()))
        .sort()
        .map((f) => path.join(dir, f));
}
/**
 * Scan a folder of things to sell.
 *
 * Subfolders present: each one is an item, already grouped by the seller.
 * Only loose images: they are returned individually so the model can look at
 * them and work out which photos belong to which item. Returning them as one
 * item would silently merge a whole moving sale into a single listing.
 */
export function scanItems(root) {
    if (!fs.existsSync(root))
        throw new Error(`Folder not found: ${root}`);
    const entries = fs.readdirSync(root, { withFileTypes: true });
    const subdirs = entries.filter((e) => e.isDirectory() && !e.name.startsWith("_") && !e.name.startsWith("."));
    if (subdirs.length > 0) {
        return {
            mode: "grouped",
            folder: root,
            items: subdirs.map((d) => {
                const dir = path.join(root, d.name);
                return { folder: dir, name: d.name, photos: collect(dir) };
            }),
        };
    }
    const files = collect(root);
    if (files.length === 0)
        throw new Error(`No images or item subfolders in ${root}`);
    let prev = null;
    const photos = files.map((p) => {
        const ms = fs.statSync(p).mtimeMs;
        const gap = prev === null ? null : Math.round((ms - prev) / 1000);
        prev = ms;
        return {
            path: p,
            name: path.basename(p),
            modified: new Date(ms).toISOString(),
            secondsAfterPrevious: gap,
        };
    });
    return { mode: "ungrouped", folder: root, photos, hint: UNGROUPED_HINT };
}
/** Every image in a folder, sorted. Lets callers pass a folder instead of paths. */
export function photosInFolder(folder) {
    if (!fs.existsSync(folder))
        throw new Error(`Folder not found: ${folder}`);
    const files = fs
        .readdirSync(folder)
        .filter((f) => IMAGE_EXT.has(path.extname(f).toLowerCase()))
        .sort()
        .map((f) => path.join(folder, f));
    if (files.length === 0)
        throw new Error(`No images in ${folder}`);
    return files;
}
/**
 * Open the create form, waiting for the form itself rather than the URL.
 *
 * Facebook bounces this route back to the Marketplace feed fairly often, and
 * does so persistently once you have opened it many times in quick succession.
 * Back off between tries, and if it never lands, say that plainly instead of
 * failing later on a missing field.
 */
async function gotoCreate(page) {
    for (let attempt = 0; attempt < 4; attempt++) {
        try {
            await page.goto(CREATE_URL, { waitUntil: "domcontentloaded", timeout: 60000 });
        }
        catch {
            /* keep trying */
        }
        await page.waitForTimeout(3000 + attempt * 2000);
        if (page.url().includes("/marketplace/create/item") && (await page.locator("label[role=combobox]").count()) > 0) {
            return;
        }
    }
    throw new Error("Facebook kept redirecting away from the create-listing form (now at " +
        page.url() +
        "). This usually means too many listing attempts in a short window. " +
        "Wait 20-30 minutes and try again; the login itself is still fine.");
}
/**
 * Choose an option from one of the form's comboboxes.
 *
 * The option list is virtualised: entries that need scrolling are not in the
 * DOM at all, so clicking by exact text silently misses anything below the
 * fold. Scroll until it appears, match case-insensitively, and when it really
 * is not there, report the options that are, so the caller can pick a real one
 * instead of guessing.
 */
async function pickFromCombobox(page, comboLabel, optionText) {
    await page.click(`label[role=combobox]:has-text("${comboLabel}")`, { timeout: 15000 });
    await page.waitForTimeout(1200);
    const seen = new Set();
    for (let i = 0; i < 30; i++) {
        // Options are plain spans in the document, with no listbox wrapper to scope
        // to, so collect every short visible leaf span and match on text.
        const options = await page.evaluate(() => [...document.querySelectorAll("span")]
            .filter((s) => s.offsetParent && !s.children.length)
            .map((s) => (s.textContent || "").trim())
            .filter((t) => t.length > 0 && t.length < 40));
        options.forEach((o) => seen.add(o));
        const match = options.find((o) => o.toLowerCase() === optionText.toLowerCase());
        if (match) {
            await page.locator(`span:text-is("${match}"):visible`).first().click({ timeout: 10000 });
            await page.waitForTimeout(800);
            return;
        }
        // Scroll whatever actually scrolls: walk up from a known option until an
        // ancestor has overflow. The popup markup carries no stable handle.
        const moved = await page.evaluate(() => {
            const anchor = [...document.querySelectorAll("span")].find((s) => s.offsetParent && !s.children.length && /^(Tools|Furniture|Household|Garden|Appliances)$/.test((s.textContent || "").trim()));
            let el = anchor?.parentElement ?? null;
            while (el && el.scrollHeight <= el.clientHeight + 4)
                el = el.parentElement;
            if (!el)
                return false;
            const before = el.scrollTop;
            el.scrollTop += 220;
            return el.scrollTop !== before;
        });
        await page.waitForTimeout(350);
        if (!moved && i > 3)
            break;
    }
    throw new Error(`"${optionText}" is not an option for ${comboLabel}. Available: ${[...seen].join(", ") || "(none found)"}`);
}
/**
 * Fill the whole create form and advance to the review ("List in more places")
 * step. Deliberately STOPS before Publish so the caller can confirm.
 * Returns a PNG screenshot buffer of the review page.
 */
export async function fillListing(input) {
    for (const p of input.photos) {
        if (!fs.existsSync(p))
            throw new Error(`Photo not found: ${p}`);
    }
    const page = await getPage();
    await gotoCreate(page);
    await page.waitForTimeout(2500);
    const fileInput = 'input[type=file][accept*="image"]';
    await page.setInputFiles(fileInput, input.photos, { timeout: 20000 });
    await page.waitForTimeout(3500);
    await page.fill('label:has-text("Title") input', input.title, { timeout: 10000 });
    await page.fill('label:has-text("Price") input', String(input.price), { timeout: 10000 });
    // Select Category and Condition before Description becomes available.
    await pickFromCombobox(page, "Category", input.category);
    await pickFromCombobox(page, "Condition", input.condition);
    // Wait until Facebook reveals the Description field.
    const descriptionField = page.locator('label:has-text("Description") textarea');
    await descriptionField.waitFor({ state: "visible", timeout: 20000 });
    await descriptionField.fill(input.description, { timeout: 10000 });
    // Advance to the audience / review step.
    await page.click('div[role=button]:has-text("Next"), span:text-is("Next")', { timeout: 10000 });
    await page.waitForTimeout(2500);
    return await page.screenshot();
}
/**
 * Fill and publish in one go, for when the seller has already approved the
 * wording and price.
 *
 * Splitting this into fill-then-publish leaves a draft alive only in the open
 * browser, so any interruption between the two loses it. Doing both inside one
 * call removes that window entirely: it either posts or it doesn't.
 *
 * The visual check the two-step flow bought is replaced by a stricter one. The
 * review page is read back and the title and price must appear on it before
 * anything is published, which catches a field that silently failed to fill.
 */
export async function postListing(input) {
    const screenshot = await fillListing(input);
    const page = await getPage();
    const review = await page.innerText("body");
    const priceText = String(input.price).replace(/[^0-9.]/g, "");
    const missing = [];
    if (!review.includes(input.title.slice(0, 40)))
        missing.push("title");
    if (priceText && !review.includes(priceText))
        missing.push("price");
    if (missing.length) {
        throw new Error(`Stopping before publish: the review page does not show the ${missing.join(" or ")} that was asked for. ` +
            `Nothing was posted. Check the form and try again.`);
    }
    const url = await publishListing();
    return { screenshot, url };
}
/**
 * Click Publish on the review step. Returns the resulting URL.
 *
 * This only works while the draft from create_listing is still on screen, which
 * holds as long as the server keeps running: both calls share one browser. If
 * the browser has been restarted in between, the draft is gone, and a bare
 * selector timeout would not explain why. Say what happened instead.
 */
export async function publishListing() {
    const page = await getPage();
    const publish = page.locator('div[role=button]:has-text("Publish"), span:text-is("Publish")').first();
    if ((await publish.count()) === 0) {
        throw new Error("No draft is waiting to be published (currently at " +
            page.url() +
            "). A draft only survives while the browser stays open, so run create_listing again and publish without restarting in between.");
    }
    await publish.click({ timeout: 10000 });
    await page.waitForTimeout(5000);
    return page.url();
}
/** Read the seller's current listings from the "Selling" page. */
export async function listMine() {
    const page = await getPage();
    await page.goto(SELLING_URL, { waitUntil: "domcontentloaded", timeout: 60000 });
    await page.waitForTimeout(4000);
    const text = await page.innerText("body");
    const screenshot = await page.screenshot();
    return { text, screenshot };
}
export async function getFacebookSellerHubStats() {
    const page = await createFacebookStatsWorkerPage();
    const result = {
        fetchedAt: new Date().toISOString(),
        source: "Facebook Marketplace Seller Dashboard",
        counts: {
            needsAttention: null,
            activePending: null,
            soldOutOfStock: null,
            drafts: null
        },
        inspectedCounts: {
            needsAttention: 0,
            activePending: 0,
            soldOutOfStock: 0,
            drafts: 0
        },
        exactCounts: {
            needsAttention: false,
            activePending: false,
            soldOutOfStock: false,
            drafts: false
        },
        insights: { clicks: null, saves: null, shares: null, followers: null },
        listingIds: {
            needsAttention: [],
            activePending: [],
            soldOutOfStock: [],
            drafts: []
        },
        notes: []
    };
    const readDashboardNumber = (text, label) => {
        const lines = text.split(/\r?\n/);
        const target = label.toLowerCase();
        for (let i = 0; i < lines.length; i++) {
            const line = lines[i];
            const position = line.toLowerCase().indexOf(target);
            if (position === -1)
                continue;
            const afterLabel = line.slice(position + label.length);
            const sameLine = afterLabel.match(/^\s*(?:\|\s*)?(\d+)\s*\+?(?=\s*(?:\||$))/);
            if (sameLine)
                return Number(sameLine[1]);
            const nextLine = (lines[i + 1] || "").match(/^\s*(\d+)\s*\+?(?=\s*(?:\||$))/);
            if (nextLine)
                return Number(nextLine[1]);
        }
        return null;
    };
    const readListingIds = async (url) => {
        await page.goto(url, { waitUntil: "domcontentloaded", timeout: 45000 });
        await page.waitForTimeout(3500);
        let previous = -1;
        let stable = 0;
        let ids = [];
        const deadline = Date.now() + 90000;
        while (stable < 3 && Date.now() < deadline) {
            await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
            await page.waitForTimeout(1200);
            ids = await page.locator('a[href*="listing_id="]').evaluateAll(links => [...new Set(links.map(link => {
                    try {
                        return new URL(link.href).searchParams.get("listing_id");
                    }
                    catch {
                        return null;
                    }
                }).filter((id) => Boolean(id)))]);
            if (ids.length === previous)
                stable++;
            else
                stable = 0;
            previous = ids.length;
        }
        const bodyText = (await page.locator("body").innerText()).toLowerCase();
        const noListings = /no (active )?listings|no listings found/.test(bodyText);
        return { ids, complete: stable >= 3 || (ids.length === 0 && noListings) };
    };
    try {
        await page.goto("https://www.facebook.com/marketplace/you/dashboard", {
            waitUntil: "domcontentloaded",
            timeout: 45000
        });
        await page.waitForTimeout(5000);
        const dashboardText = await page.locator("body").innerText();
        result.counts.needsAttention = readDashboardNumber(dashboardText, "Needs attention");
        result.counts.activePending = readDashboardNumber(dashboardText, "Active & pending");
        result.counts.soldOutOfStock = readDashboardNumber(dashboardText, "Sold & out of stock");
        result.counts.drafts = readDashboardNumber(dashboardText, "Drafts");
        result.insights.clicks = readDashboardNumber(dashboardText, "Clicks on listings");
        result.insights.saves = readDashboardNumber(dashboardText, "Listing saves");
        result.insights.shares = readDashboardNumber(dashboardText, "Listing shares");
        result.insights.followers = readDashboardNumber(dashboardText, "Marketplace followers");
        const categories = [
            {
                key: "needsAttention",
                url: "https://www.facebook.com/marketplace/you/selling/?referral_surface=seller_hub"
            },
            {
                key: "activePending",
                url: "https://www.facebook.com/marketplace/you/selling/?referral_surface=seller_hub&status%5B0%5D=IN_STOCK"
            },
            {
                key: "soldOutOfStock",
                url: "https://www.facebook.com/marketplace/you/selling/?referral_surface=seller_hub&status%5B0%5D=OUT_OF_STOCK"
            },
            {
                key: "drafts",
                url: "https://www.facebook.com/marketplace/you/selling/?referral_surface=seller_hub&state=DRAFT"
            }
        ];
        for (const category of categories) {
            const read = await readListingIds(category.url);
            result.listingIds[category.key] = read.ids;
            result.inspectedCounts[category.key] = read.ids.length;
            result.exactCounts[category.key] = read.complete;
            if (!read.complete) {
                result.notes.push(`${category.key}: scan reached its 90-second safety limit or did not reach a confirmed stable end; scanned count may be incomplete.`);
            }
        }
        const dashboardDrafts = result.counts.drafts;
        if (dashboardDrafts !== null &&
            dashboardDrafts >= 5 &&
            result.inspectedCounts.drafts < dashboardDrafts) {
            result.notes.push("Scanned draft listings are fewer than the Seller Dashboard indicator; verify Facebook loading or filters.");
            result.exactCounts.drafts = false;
        }
        return result;
    }
    finally {
        await page.close().catch(() => { });
    }
}
/**
 * Fill Marketplace form and save it as a draft.
 * Never clicks Next or Publish.
 */
export async function saveDraftListing(input, pageOverride) {
    for (const p of input.photos) {
        if (!fs.existsSync(p))
            throw new Error(`Photo not found: ${p}`);
    }
    const page = pageOverride ?? await getPage();
    await gotoCreate(page);
    await page.waitForTimeout(2500);
    const fileInput = 'input[type=file][accept*="image"]';
    await page.setInputFiles(fileInput, input.photos, { timeout: 20000 });
    await page.waitForTimeout(3500);
    await page.fill('label:has-text("Title") input', input.title, { timeout: 10000 });
    await page.fill('label:has-text("Price") input', String(input.price), { timeout: 10000 });
    // Select Category and Condition before Description becomes available.
    await pickFromCombobox(page, "Category", input.category);
    await pickFromCombobox(page, "Condition", input.condition);
    // Wait until Facebook reveals the Description field.
    const descriptionField = page.locator('label:has-text("Description") textarea');
    await descriptionField.waitFor({ state: "visible", timeout: 20000 });
    await descriptionField.fill(input.description, { timeout: 10000 });
    const saveButton = page.locator('[role="button"]').filter({ hasText: /^Save draft$/ }).first();
    if (await saveButton.count() === 0) {
        throw new Error("Save draft button not found. Listing was not submitted.");
    }
    await saveButton.click({ timeout: 10000 });
    await page.waitForTimeout(4000);
    return await page.screenshot();
}
export async function saveDashboardDraft(input) {
    if (!input.photos?.length)
        throw new Error("At least one product photo is required.");
    if (input.photos.length > 10)
        throw new Error("Maximum 10 photos are allowed.");
    const tempDir = path.join(process.cwd(), "tmp-marketplace-drafts", `draft-${Date.now()}`);
    fs.mkdirSync(tempDir, { recursive: true });
    try {
        const files = input.photos.map((photo, index) => {
            const match = /^data:(image\/(?:jpeg|png|webp|gif));base64,([A-Za-z0-9+/=]+)$/.exec(photo.data);
            if (!match)
                throw new Error(`Invalid image data: ${photo.name || index + 1}`);
            const extension = { "image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp", "image/gif": ".gif" }[match[1]];
            const file = path.join(tempDir, `${String(index + 1).padStart(2, "0")}${extension}`);
            fs.writeFileSync(file, Buffer.from(match[2], "base64"));
            return file;
        });
        return await saveDraftListing({
            title: input.title,
            price: input.price,
            description: input.description,
            category: input.category,
            condition: input.condition,
            photos: files,
        });
    }
    finally {
        fs.rmSync(tempDir, { recursive: true, force: true });
    }
}
export async function saveDashboardDraftBatch(input, quantity) {
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 100) {
        throw new Error("Quantity must be between 1 and 100.");
    }
    if (!input.photos?.length)
        throw new Error("At least one product photo is required.");
    if (input.photos.length > 10)
        throw new Error("Maximum 10 photos are allowed.");
    const baseDir = path.join(process.cwd(), "tmp-marketplace-drafts");
    fs.mkdirSync(baseDir, { recursive: true });
    const tempDir = fs.mkdtempSync(path.join(baseDir, "batch-"));
    let completed = 0;
    let nextJob = 0;
    const errors = [];
    try {
        const files = input.photos.map((photo, index) => {
            const match = /^data:(image\/(?:jpeg|png|webp|gif));base64,([A-Za-z0-9+/=]+)$/.exec(photo.data);
            if (!match)
                throw new Error(`Invalid image data: ${photo.name || index + 1}`);
            const extension = {
                "image/jpeg": ".jpg",
                "image/png": ".png",
                "image/webp": ".webp",
                "image/gif": ".gif"
            }[match[1]];
            const file = path.join(tempDir, `${String(index + 1).padStart(2, "0")}${extension}`);
            fs.writeFileSync(file, Buffer.from(match[2], "base64"));
            return file;
        });
        const workerCount = Math.min(4, quantity);
        const worker = async () => {
            while (true) {
                const jobNumber = nextJob++;
                if (jobNumber >= quantity)
                    return;
                let page;
                try {
                    page = await createFacebookWorkerPage();
                    await saveDraftListing({
                        title: input.title,
                        price: input.price,
                        description: input.description,
                        category: input.category,
                        condition: input.condition,
                        photos: files
                    }, page);
                    completed++;
                }
                catch (error) {
                    errors.push(`Draft ${jobNumber + 1}: ${error instanceof Error ? error.message : String(error)}`);
                }
                finally {
                    if (page && !page.isClosed()) {
                        await page.close().catch(() => { });
                    }
                }
            }
        };
        await Promise.all(Array.from({ length: workerCount }, () => worker()));
        return {
            target: quantity,
            completed,
            failed: errors.length,
            remaining: quantity - completed - errors.length,
            errors
        };
    }
    finally {
        fs.rmSync(tempDir, { recursive: true, force: true });
    }
}
