import { chromium } from "playwright";
// Connect to the already-running FB Testing Chrome.
// The Chrome process is owned by the user, not by this backend.
const CDP_URL = process.env.FB_MCP_CDP_URL || "";
let browser = null;
let ctx = null;
async function isAlive(context) {
    try {
        const pages = context.pages();
        if (pages.length > 0) {
            await pages[0].evaluate(() => 1);
        }
        return true;
    }
    catch {
        return false;
    }
}
export async function getContext() {
    if (ctx && await isAlive(ctx)) {
        return ctx;
    }
    ctx = null;
    browser = null;
    if (!CDP_URL) throw new Error("No profile-specific Chrome debugging port was supplied.");
    const connectedBrowser = await chromium.connectOverCDP(CDP_URL);
    const contexts = connectedBrowser.contexts();
    if (!contexts.length) {
        await connectedBrowser.close().catch(() => { });
        throw new Error("No Chrome browser context was found at " + CDP_URL);
    }
    browser = connectedBrowser;
    ctx = contexts[0];
    return ctx;
}
/**
 * Return a Facebook tab only.
 * Never reuse or navigate the MarketPilot dashboard tab.
 */
export async function getPage() {
    const context = await getContext();
    const pages = context.pages();
    const facebookPage = pages.find((page) => {
        try {
            return new URL(page.url()).hostname === "www.facebook.com"
                || new URL(page.url()).hostname === "facebook.com";
        }
        catch {
            return false;
        }
    });
    if (facebookPage)
        return facebookPage;
    return await context.newPage();
}
/** True if a Facebook session cookie (c_user) is present. */
export async function isLoggedIn() {
    const context = await getContext();
    const cookies = await context.cookies("https://www.facebook.com");
    return cookies.some((cookie) => cookie.name === "c_user" && !!cookie.value);
}
/**
 * Disconnect Playwright from Chrome without closing the user's Chrome process.
 */
export async function closeContext() {
    const connectedBrowser = browser;
    browser = null;
    ctx = null;
    if (connectedBrowser) {
        await connectedBrowser.close().catch(() => { });
    }
}
export function profileDir() {
    return `Existing Chrome profile (CDP: ${CDP_URL})`;
}
/** Check login only if this backend is already connected. Never connect or launch. */
export async function isLoggedInIfOpen() {
    if (!ctx)
        return false;
    try {
        const cookies = await ctx.cookies("https://www.facebook.com");
        return cookies.some((cookie) => cookie.name === "c_user" && !!cookie.value);
    }
    catch {
        return false;
    }
}
/**
 * Create a dedicated Facebook worker tab.
 * Never reuses or closes the user's main Facebook tab.
 */
export async function createFacebookWorkerPage() {
    const context = await getContext();
    const pages = context.pages();
    let foreground;
    for (const existing of pages) {
        try {
            if (await existing.evaluate(() => document.visibilityState === "visible")) {
                foreground = existing;
                break;
            }
        }
        catch { }
    }
    const worker = await context.newPage();
    if (foreground && !foreground.isClosed()) {
        await foreground.bringToFront().catch(() => { });
    }
    return worker;
}
/**
 * Create a background-only worker tab for Seller Hub statistics.
 * Does not change the shared worker used by batch draft creation.
 */
export async function createFacebookStatsWorkerPage() {
    const context = await getContext();
    const connectedBrowser = browser;
    if (!connectedBrowser) {
        throw new Error("Chrome CDP connection is not available.");
    }
    const existingPages = new Set(context.pages());
    const cdp = await connectedBrowser.newBrowserCDPSession();
    let targetId;
    try {
        const pagePromise = context.waitForEvent("page", { timeout: 15000 });
        const target = await cdp.send("Target.createTarget", {
            url: "about:blank",
            background: true
        });
        targetId = target.targetId;
        const worker = await pagePromise;
        if (existingPages.has(worker)) {
            throw new Error("Chrome did not create a separate statistics tab.");
        }
        return worker;
    }
    catch (error) {
        if (targetId) {
            await cdp.send("Target.closeTarget", { targetId }).catch(() => { });
        }
        throw error;
    }
    finally {
        await cdp.detach().catch(() => { });
    }
}
