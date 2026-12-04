import { test, expect } from "@playwright/test";
import type { ChatReply } from "../src/lib/chat-types";
import type { CatalogMovie, Movie } from "../src/lib/types";

const film: Movie = {
  tmdbId: 1, title: "The Archive", originalTitle: "The Archive", year: 1999,
  runtimeMinutes: 120, countries: ["France"], directors: ["A Director"], actors: [],
  plot: "A librarian discovers a mystery.", plotShortened: false, awards: [], awardWarning: null,
  wikidataId: null, sourceUrl: "https://www.themoviedb.org/movie/1", fetchedAt: "2026-01-01T00:00:00.000Z",
};
const matches = [
  { tmdbId: 1, title: film.title, originalTitle: film.title, year: 1999 },
  { tmdbId: 2, title: film.title, originalTitle: film.title, year: 2020 },
];
const base: ChatReply = {
  sessionId: "test-session", text: "Which release year?", matches, movie: null, confirmationId: null, saved: false,
};

test.describe("touchscreen composer", () => {
test.use({ hasTouch: true, isMobile: true });

test("attachment controls and prompt remain inline across screen sizes", async ({ page }) => {
  await page.route("**/api/catalog", (route) => route.fulfill({ json: { movies: [] } }));
  await page.goto("/");
  const attach = page.getByRole("button", { name: "Attach cover photo" });
  const camera = page.getByRole("button", { name: "Take cover photo" });
  const input = page.getByRole("textbox", { name: "Chat with CineVault" });
  const send = page.getByRole("button", { name: "Send message" });
  for (const width of [320, 375, 1024]) {
    await page.setViewportSize({ width, height: 812 });
    const boxes = await Promise.all([attach, camera, input, send].map((element) => element.boundingBox()));
    expect(boxes.every(Boolean)).toBe(true);
    const [attachBox, cameraBox, inputBox, sendBox] = boxes.map((box) => box!);
    expect(cameraBox.x - (attachBox.x + attachBox.width)).toBe(4);
    expect(inputBox.x).toBeGreaterThan(cameraBox.x);
    expect(sendBox.x).toBeGreaterThan(inputBox.x);
    for (const box of [cameraBox, inputBox, sendBox]) {
      expect(Math.abs((box.y + box.height / 2) - (attachBox.y + attachBox.height / 2))).toBeLessThan(2);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  }
  const fileChooser = page.waitForEvent("filechooser");
  await attach.click();
  expect(await (await fileChooser).element().getAttribute("id")).toBe("chat-cover");
  const cameraChooser = page.waitForEvent("filechooser");
  await camera.click();
  expect(await (await cameraChooser).element().getAttribute("id")).toBe("chat-camera");
});

test("typing moves the mobile prompt above the controls and uses the full width", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.route("**/api/catalog", (route) => route.fulfill({ json: { movies: [] } }));
  await page.goto("/");
  const attach = page.getByRole("button", { name: "Attach cover photo" });
  const camera = page.getByRole("button", { name: "Take cover photo" });
  const input = page.getByRole("textbox", { name: "Chat with CineVault" });
  const send = page.getByRole("button", { name: "Send message" });
  const inlineWidth = (await input.boundingBox())!.width;
  await input.fill("I am looking for a film about a detective investigating a mystery.");
  const [attachBox, cameraBox, inputBox, sendBox] = await Promise.all(
    [attach, camera, input, send].map(async (element) => (await element.boundingBox())!),
  );
  expect(inputBox.width).toBeGreaterThan(inlineWidth);
  expect(inputBox.x).toBe(attachBox.x);
  expect(inputBox.x + inputBox.width).toBe(sendBox.x + sendBox.width);
  expect(inputBox.y + inputBox.height).toBeLessThanOrEqual(attachBox.y);
  expect(cameraBox.y).toBe(attachBox.y);
  expect(sendBox.y).toBe(attachBox.y);
  expect(await input.evaluate((element) => element.scrollHeight <= element.clientHeight)).toBe(true);
  await page.setViewportSize({ width: 1024, height: 812 });
  await expect.poll(async () => {
    const [text, icon] = await Promise.all([input.boundingBox(), attach.boundingBox()]);
    return Math.abs((text!.y + text!.height) - (icon!.y + icon!.height));
  }).toBeLessThan(2);
  await page.setViewportSize({ width: 375, height: 812 });
  await input.fill("");
  await expect.poll(async () => (await input.boundingBox())!.width).toBe(inlineWidth);
});
});

test("desktop hides camera controls and allows replacing an attachment", async ({ page }) => {
  await page.route("**/api/catalog", (route) => route.fulfill({ json: { movies: [] } }));
  await page.goto("/");
  await expect(page.locator('button[aria-label="Take cover photo"]')).toBeHidden();
  const attach = page.getByRole("button", { name: "Attach cover photo" });
  const chooser = page.waitForEvent("filechooser");
  await attach.click();
  await (await chooser).setFiles({
    name: "cover.png", mimeType: "image/png",
    buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64"),
  });
  await expect(page.getByAltText("Chat cover photo preview")).toBeVisible();
  await expect(page.getByText("Retake photo", { exact: true })).toBeHidden();
  const replace = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Replace photo" }).click();
  expect(await (await replace).element().getAttribute("id")).toBe("chat-cover");
});

test("send button changes from a speech bubble to an arrow when ready", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.route("**/api/catalog", (route) => route.fulfill({ json: { movies: [] } }));
  await page.route("**/api/chat", (route) => route.fulfill({ json: { ...base, text: "Received.", matches: [] } }));
  await page.goto("/");
  const send = page.getByRole("button", { name: "Send message" });
  const input = page.getByRole("textbox", { name: "Chat with CineVault" });
  await expect(send).toBeDisabled();
  const initialIcon = await send.locator("path").getAttribute("d");
  const initialColors = await send.evaluate((button) => {
    const style = getComputedStyle(button);
    return { background: style.backgroundColor, color: style.color };
  });
  const bounds = await send.boundingBox();
  expect(bounds?.width).toBe(44);
  expect(bounds?.height).toBe(44);
  await input.fill("   ");
  await expect(send).toBeDisabled();
  await input.fill("Hello");
  await expect(send).toBeEnabled();
  expect(await send.locator("path").getAttribute("d")).not.toBe(initialIcon);
  const readyColors = await send.evaluate((button) => {
    const style = getComputedStyle(button);
    return { background: style.backgroundColor, color: style.color };
  });
  expect(initialColors.background).toBe("rgba(0, 0, 0, 0)");
  expect(readyColors.background).toBe(initialColors.background);
  expect(readyColors.color).not.toBe(initialColors.color);
  await input.press("Enter");
  await expect(page.getByRole("log").getByText("Received.")).toBeVisible();
  await expect(send).toBeDisabled();
  await expect(send.locator("path")).toHaveAttribute("d", initialIcon!);
  await page.locator("#chat-cover").setInputFiles({
    name: "cover.png", mimeType: "image/png",
    buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64"),
  });
  await expect(send).toBeEnabled();
  expect(await send.locator("path").getAttribute("d")).not.toBe(initialIcon);
  await page.getByRole("button", { name: "Remove attachment" }).click();
  await expect(send).toBeDisabled();
  await expect(send.locator("path")).toHaveAttribute("d", initialIcon!);
});

test("chat composer grows and shrinks with text and viewport changes", async ({ page }) => {
  const message = "I am looking for a film about a detective investigating a mystery. Can you help me find it?";
  await page.setViewportSize({ width: 375, height: 812 });
  await page.route("**/api/catalog", (route) => route.fulfill({ json: { movies: [] } }));
  await page.route("**/api/chat", (route) => {
    expect(route.request().postDataJSON().message).toBe(message);
    return route.fulfill({ json: { ...base, text: "Received.", matches: [] } });
  });
  await page.goto("/");
  const input = page.getByRole("textbox", { name: "Chat with CineVault" });
  const initialHeight = (await input.boundingBox())!.height;
  await input.fill(message);
  const expandedHeight = (await input.boundingBox())!.height;
  expect(expandedHeight).toBeGreaterThan(initialHeight);
  expect(await input.evaluate((element) => element.scrollHeight <= element.clientHeight)).toBe(true);
  await page.setViewportSize({ width: 1024, height: 812 });
  await expect.poll(async () => (await input.boundingBox())!.height).toBeLessThan(expandedHeight);
  await page.setViewportSize({ width: 375, height: 812 });
  await expect.poll(async () => (await input.boundingBox())!.height).toBe(expandedHeight);
  await input.fill("Short");
  await expect.poll(async () => (await input.boundingBox())!.height).toBe(initialHeight);
  await input.press("Shift+Enter");
  await expect(input).toHaveValue("Short\n");
  await expect.poll(async () => (await input.boundingBox())!.height).toBeGreaterThan(initialHeight);
  await input.fill(message);
  await input.press("Enter");
  await expect(page.getByRole("log").getByText("Received.")).toBeVisible();
  await expect(input).toHaveValue("");
  await expect.poll(async () => (await input.boundingBox())!.height).toBe(initialHeight);
});

test("chat is primary, supports disambiguation, and only the confirmation button saves", async ({ page }) => {
  const actions: string[] = [];
  const generated = {
    ...film, plotShortened: true,
    aiPlotSummary: "A librarian discovers a hidden message in a film archive and joins a detective to investigate its mysterious origins.",
    aiSummaryVersion: 1,
  };
  let catalog: CatalogMovie[] = [];
  await page.route("**/api/catalog", async (route) => {
    expect(route.request().method()).toBe("GET");
    await route.fulfill({ json: { movies: catalog } });
  });
  await page.route("**/api/chat", async (route) => {
    const body = route.request().postDataJSON();
    actions.push(body.action);
    if (body.action === "message") {
      expect(body.message).toBe("Add The Archive");
      await route.fulfill({ json: base });
    } else if (body.action === "select") {
      expect(body).toEqual({ action: "select", sessionId: base.sessionId, tmdbId: 1 });
      await route.fulfill({ json: { ...base, text: "Review before adding.", movie: generated, confirmationId: "review-token" } });
    } else if (body.action === "confirm") {
      expect(body).toEqual({ action: "confirm", sessionId: base.sessionId, confirmationId: "review-token", formats: ["dvd", "bluray"], dvdScreenFormat: null });
      catalog = [{ ...generated, formats: ["dvd", "bluray"], id: "tmdb-1", libraryId: "default", savedAt: film.fetchedAt }];
      await route.fulfill({ json: { ...base, text: "The Archive (1999) is in your catalog.", matches: [], movie: catalog[0], saved: true } });
    } else {
      throw new Error(`Unexpected action ${body.action}`);
    }
  });
  await page.goto("/");
  await expect(page.getByRole("region", { name: "Movie chat" })).toBeVisible();
  await page.getByRole("textbox", { name: "Chat with CineVault" }).fill("Add The Archive");
  await page.getByRole("button", { name: "Send message" }).click();
  const log = page.getByRole("log", { name: "Conversation" });
  await expect(log.getByText("Which release year?")).toBeVisible();
  expect(catalog).toEqual([]);
  await log.getByRole("button", { name: "The Archive (1999)", exact: true }).click();
  const details = page.getByRole("region", { name: "Chat film details" });
  await expect(details.getByText("120 minutes")).toBeVisible();
  await expect(details.getByText(generated.aiPlotSummary, { exact: true })).toBeVisible();
  await expect(details.getByText("AI-generated from the TMDB synopsis (v1).", { exact: false })).toBeVisible();
  await expect(details.getByText(film.plot!, { exact: true })).toHaveCount(0);
  await expect(details.getByText("shortened to 29 words", { exact: false })).toHaveCount(0);
  expect(catalog).toEqual([]);
  await page.getByRole("button", { name: /My catalog/ }).click();
  await page.getByRole("button", { name: "Chat", exact: true }).click();
  await expect(details).toBeVisible();
  const confirm = page.getByRole("button", { name: "Confirm add The Archive (1999)", exact: true });
  await expect(confirm).toBeDisabled();
  await details.getByLabel("DVD", { exact: true }).check();
  await expect(details.getByLabel("Presentation", { exact: true })).toHaveValue("");
  await details.getByLabel("Blu-ray", { exact: true }).check();
  await confirm.click();
  await expect(confirm).toBeDisabled();
  await expect(log.getByText("The Archive (1999) is in your catalog.")).toBeVisible();
  expect(actions).toEqual(["message", "select", "confirm"]);
  await page.getByRole("button", { name: /My catalog/ }).click();
  await expect(page.locator("summary")).toContainText("The Archive");
  await page.locator("summary").click();
  await expect(page.getByRole("region", { name: "Saved DVD catalog" }).getByText(generated.aiPlotSummary, { exact: true })).toBeVisible();
});

test("ownership replies display saved candidates, and an owned review has no confirm action", async ({ page }) => {
  await page.route("**/api/catalog", (route) => route.fulfill({ json: { movies: [] } }));
  await page.route("**/api/chat", async (route) => {
    const body = route.request().postDataJSON();
    if (body.action === "select") {
      await route.fulfill({ json: { ...base, text: "This film is already in your catalog.", movie: film, saved: true } });
    } else {
      await route.fulfill({ json: { ...base, text: "The Archive (1999) matches a saved title." } });
    }
  });
  await page.goto("/");
  await page.getByRole("textbox", { name: "Chat with CineVault" }).fill("Do I own The Archive?");
  await page.getByRole("button", { name: "Send message" }).click();
  await expect(page.getByText("The Archive (1999) matches a saved title.")).toBeVisible();
  await page.getByRole("button", { name: "The Archive (1999)", exact: true }).click();
  await expect(page.getByRole("region", { name: "Chat film details" }).getByText("In your catalog; format not recorded.", { exact: false })).toBeVisible();
  await expect(page.getByRole("button", { name: /Confirm add/ })).toHaveCount(0);
});

test("catalog chat results display deterministic totals, truncation and unknown warnings even when the model omits them", async ({ page }) => {
  await page.route("**/api/catalog", (route) => {
    expect(route.request().method()).toBe("GET");
    return route.fulfill({ json: { movies: [] } });
  });
  await page.route("**/api/chat", (route) => route.fulfill({ json: {
    ...base, text: "Here are your films.", matches: [matches[0]], catalogSearch: { total: 25, unknownCount: 2 },
  } }));
  await page.goto("/");
  await page.getByRole("textbox", { name: "Chat with CineVault" }).fill("Show 90s sci-fi in my catalog with major wins");
  await page.getByRole("button", { name: "Send message" }).click();
  const log = page.getByRole("log");
  await expect(log.getByText("25 saved films match.", { exact: false })).toContainText("Showing the first 1");
  await expect(log.getByText("2 additional films could not be fully evaluated", { exact: false })).toBeVisible();
  await expect(log.getByRole("button", { name: "The Archive (1999)", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: /Confirm add/ })).toHaveCount(0);
});

test("a cover enters the chat candidate flow only on explicit upload and never saves automatically", async ({ page }) => {
  let identifications = 0;
  await page.route("**/api/catalog", (route) => {
    expect(route.request().method()).toBe("GET");
    return route.fulfill({ json: { movies: [] } });
  });
  await page.route("**/api/movies/identify", (route) => {
    identifications++;
    expect(route.request().headers()["content-type"]).toBe("image/jpeg");
    return route.fulfill({ json: { title: "The Archive" } });
  });
  await page.route("**/api/chat", (route) => {
    expect(route.request().postDataJSON()).toEqual({ action: "cover", title: "The Archive", format: null, dvdScreenFormat: null });
    return route.fulfill({ json: { ...base, text: 'The cover suggests "The Archive". Choose the correct film.' } });
  });
  await page.goto("/");
  const chooserPromise = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Attach cover photo" }).click();
  const chooser = await chooserPromise;
  await chooser.setFiles({
    name: "cover.png", mimeType: "image/png",
    buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64"),
  });
  await expect(page.getByAltText("Chat cover photo preview")).toBeVisible();
  await page.getByRole("textbox", { name: "Chat with CineVault" }).fill("What is this film?");
  await expect(page.getByText("Text is shown in chat but not used to identify the photo.", { exact: false })).toBeVisible();
  expect(identifications).toBe(0);
  await page.getByRole("button", { name: "Send message" }).click();
  await expect(page.getByRole("log").getByText("What is this film?", { exact: false })).toBeVisible();
  await expect(page.getByRole("log").getByRole("button", { name: "The Archive (1999)", exact: true })).toBeVisible();
  await expect(page.getByAltText("Chat cover photo preview")).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Confirm add/ })).toHaveCount(0);
  expect(identifications).toBe(1);
});

test("removing an attachment preserves the draft and sends no photo", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  let uploads = 0;
  await page.route("**/api/catalog", (route) => route.fulfill({ json: { movies: [] } }));
  await page.route("**/api/movies/identify", (route) => {
    uploads++;
    return route.fulfill({ json: { title: "The Archive" } });
  });
  await page.route("**/api/chat", (route) => {
    expect(route.request().postDataJSON()).toEqual({ action: "message", message: "Find The Archive" });
    return route.fulfill({ json: base });
  });
  await page.goto("/");
  const input = page.getByRole("textbox", { name: "Chat with CineVault" });
  await input.fill("Find The Archive");
  await page.locator("#chat-cover").setInputFiles({
    name: "cover.png", mimeType: "image/png",
    buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64"),
  });
  await page.getByRole("button", { name: "Remove attachment" }).click();
  await expect(page.getByAltText("Chat cover photo preview")).toHaveCount(0);
  await expect(input).toHaveValue("Find The Archive");
  await page.getByRole("button", { name: "Send message" }).click();
  await expect(page.getByRole("log").getByText("Which release year?")).toBeVisible();
  expect(uploads).toBe(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test("DVD presentation suggestions can be corrected before saving, edited later and cleared with DVD removal", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  let catalog: CatalogMovie[] = [];
  let formatUpdates = 0;
  await page.route("**/api/catalog", (route) => route.fulfill({ json: { movies: catalog } }));
  await page.route("**/api/movies/identify", (route) => route.fulfill({
    json: { title: "The Archive", format: "dvd", dvdScreenFormat: "widescreen" },
  }));
  await page.route("**/api/chat", (route) => {
    const body = route.request().postDataJSON();
    const suggested = { ...base, suggestedFormat: "dvd", suggestedDvdScreenFormat: "widescreen" };
    if (body.action === "cover") {
      expect(body).toEqual({ action: "cover", title: "The Archive", format: "dvd", dvdScreenFormat: "widescreen" });
      return route.fulfill({ json: suggested });
    }
    if (body.action === "select") {
      return route.fulfill({ json: { ...suggested, movie: film, confirmationId: "review-token" } });
    }
    expect(body.action).toBe("confirm");
    expect(body.formats).toEqual(["dvd", "digital"]);
    expect(body.dvdScreenFormat).toBe("both");
    catalog = [{ ...film, formats: ["dvd", "digital"], dvdScreenFormat: "both", id: "tmdb-1", libraryId: "default", savedAt: film.fetchedAt }];
    return route.fulfill({ json: { ...base, movie: catalog[0], saved: true } });
  });
  await page.route("**/api/catalog/formats", (route) => {
    const body = route.request().postDataJSON();
    expect(body.expectedDvdScreenFormat).toBe(catalog[0].dvdScreenFormat ?? null);
    formatUpdates++;
    catalog = [{ ...catalog[0], formats: body.formats, dvdScreenFormat: body.dvdScreenFormat }];
    return route.fulfill({ json: { movie: catalog[0] } });
  });
  await page.goto("/");
  await page.locator("#chat-cover").setInputFiles({
    name: "dvd-back.png", mimeType: "image/png",
    buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64"),
  });
  await page.getByRole("button", { name: "Send message" }).click();
  await page.getByRole("button", { name: "The Archive (1999)", exact: true }).click();
  const review = page.getByRole("region", { name: "Chat film details" });
  await expect(review.getByText("AI suggests DVD presentation: Widescreen;", { exact: false })).toBeVisible();
  const screen = review.getByLabel("Presentation", { exact: true });
  await expect(screen).toHaveValue("widescreen");
  await screen.selectOption("both");
  await review.getByLabel("Digital", { exact: true }).check();
  expect(catalog).toEqual([]);
  await review.getByRole("button", { name: "Confirm add The Archive (1999)", exact: true }).click();
  await expect(review.getByRole("combobox")).toBeDisabled();
  await page.reload();
  await page.getByRole("button", { name: /My catalog/ }).click();
  await expect(page.locator("summary")).toContainText("DVD \u00b7 Both, Digital");
  await expect(page.locator("summary")).not.toContainText("DVD screen:");
  await page.locator("summary").click();
  const saved = page.getByRole("region", { name: "Saved DVD catalog" });
  const savedScreen = saved.getByLabel("Presentation", { exact: true });
  await expect(savedScreen).toHaveValue("both");
  await savedScreen.selectOption("fullscreen");
  await saved.getByRole("button", { name: "Update formats" }).click();
  await expect(page.locator("summary")).toContainText("DVD \u00b7 Fullscreen");
  await expect(savedScreen).toHaveValue("fullscreen");
  await expect(saved.getByRole("button", { name: "Update formats" })).toBeDisabled();
  await savedScreen.selectOption("");
  await saved.getByRole("button", { name: "Update formats" }).click();
  await expect(page.locator("summary")).toContainText("DVD, Digital");
  await expect(savedScreen).toHaveValue("");
  await savedScreen.selectOption("widescreen");
  await saved.getByRole("button", { name: "Update formats" }).click();
  await expect(page.locator("summary")).toContainText("DVD \u00b7 Widescreen");
  await saved.getByLabel("DVD", { exact: true }).uncheck();
  await expect(savedScreen).toHaveCount(0);
  await saved.getByRole("button", { name: "Update formats" }).click();
  await expect(page.locator("summary")).not.toContainText("DVD");
  expect(catalog[0].dvdScreenFormat).toBeNull();
  expect(catalog[0].formats).toEqual(["digital"]);
  expect(formatUpdates).toBe(4);
  expect(catalog[0].plot).toBe(film.plot);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test.describe("phone camera", () => {
test.use({ hasTouch: true, isMobile: true });
test("supports preview, canceled retakes and large originals without uploading before Send", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 600 });
  let uploads = 0;
  await page.route("**/api/catalog", (route) => route.fulfill({ json: { movies: [] } }));
  await page.route("**/api/movies/identify", (route) => {
    uploads++;
    expect(route.request().headers()["content-type"]).toBe("image/jpeg");
    expect(route.request().postDataBuffer()!.length).toBeLessThan(5 * 1024 * 1024);
    return route.fulfill({ json: { title: "The Archive" } });
  });
  await page.route("**/api/chat", (route) => route.fulfill({ json: base }));
  await page.goto("/");
  await expect(page.locator("#chat-camera")).toHaveAttribute("capture", "environment");
  await expect(page.locator("#chat-cover")).not.toHaveAttribute("capture");
  const draft = page.getByRole("textbox", { name: "Chat with CineVault" });
  await draft.fill("What is this film?");
  const photo = {
    name: "phone-cover.png", mimeType: "image/png",
    buffer: Buffer.concat([
      Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64"),
      Buffer.alloc(6 * 1024 * 1024),
    ]),
  };
  const chooserPromise = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Take cover photo", exact: true }).click();
  await (await chooserPromise).setFiles(photo);
  const preview = page.getByAltText("Chat cover photo preview");
  await expect(preview).toBeVisible();
  const originalPreview = await preview.getAttribute("src");
  const retake = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Retake photo" }).click();
  await (await retake).setFiles([]);
  await expect(preview).toHaveAttribute("src", originalPreview!);
  await expect(draft).toHaveValue("What is this film?");
  expect(uploads).toBe(0);
  const replace = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Retake photo" }).click();
  await (await replace).setFiles({ ...photo, name: "retaken-cover.png" });
  await expect(page.getByText("retaken-cover.png", { exact: true })).toBeVisible();
  await expect(preview).not.toHaveAttribute("src", originalPreview!);
  await page.setViewportSize({ width: 320, height: 380 });
  await draft.focus();
  const send = page.getByRole("button", { name: "Send message" });
  await expect(send).toBeInViewport();
  expect(await send.evaluate((button) => button.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  expect(uploads).toBe(0);
  await send.click();
  await expect(page.getByRole("log").getByText("Which release year?")).toBeVisible();
  expect(uploads).toBe(1);
});
});

test("unsupported HEIC offers a local fallback and preserves the draft without uploading", async ({ page }) => {
  let uploads = 0;
  await page.addInitScript(() => {
    window.createImageBitmap = async () => { throw new Error("Unsupported"); };
    HTMLImageElement.prototype.decode = async () => { throw new Error("Unsupported"); };
  });
  await page.route("**/api/catalog", (route) => route.fulfill({ json: { movies: [] } }));
  await page.route("**/api/movies/identify", (route) => {
    uploads++;
    return route.abort();
  });
  await page.goto("/");
  const draft = page.getByRole("textbox", { name: "Chat with CineVault" });
  await draft.fill("Keep my film question");
  await page.locator("#chat-camera").setInputFiles({
    name: "phone.heic", mimeType: "image/heic", buffer: Buffer.from("unsupported-heic"),
  });
  const error = page.getByRole("alert").filter({ hasText: "Your browser could not open this photo" });
  await expect(error).toContainText("export it as JPEG");
  await expect(error).toContainText("Most Compatible");
  await expect(draft).toHaveValue("Keep my film question");
  await expect(page.getByAltText("Chat cover photo preview")).toHaveCount(0);
  expect(uploads).toBe(0);
});

test("portrait EXIF rotation is applied to both the prepared preview and upload", async ({ page }) => {
  await page.route("**/api/catalog", (route) => route.fulfill({ json: { movies: [] } }));
  await page.route("**/api/movies/identify", async (route) => {
    const dimensions = await page.evaluate(async (bytes) => {
      const bitmap = await createImageBitmap(new Blob([new Uint8Array(bytes)], { type: "image/jpeg" }));
      const size = { width: bitmap.width, height: bitmap.height };
      bitmap.close();
      return size;
    }, Array.from(route.request().postDataBuffer()!));
    expect(dimensions).toEqual({ width: 20, height: 40 });
    await route.fulfill({ json: { title: "The Archive" } });
  });
  await page.route("**/api/chat", (route) => route.fulfill({ json: base }));
  await page.goto("/");
  const jpeg = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 40;
    canvas.height = 20;
    return canvas.toDataURL("image/jpeg").split(",")[1];
  });
  const original = Buffer.from(jpeg, "base64");
  const orientation = Buffer.from("ffe1002245786966000049492a0008000000010012010300010000000600000000000000", "hex");
  await page.locator("#chat-camera").setInputFiles({
    name: "portrait.jpg", mimeType: "image/jpeg",
    buffer: Buffer.concat([original.subarray(0, 2), orientation, original.subarray(2)]),
  });
  const preview = page.getByAltText("Chat cover photo preview");
  await expect(preview).toBeVisible();
  await expect.poll(() => preview.evaluate((image: HTMLImageElement) => [image.naturalWidth, image.naturalHeight])).toEqual([20, 40]);
  await page.getByRole("button", { name: "Send message" }).click();
  await expect(page.getByRole("log").getByText("Which release year?")).toBeVisible();
});

for (const kind of ["question", "cover"] as const) test(`a single ${kind} result opens details without saving`, async ({ page }) => {
  const actions: string[] = [];
  await page.route("**/api/catalog", (route) => route.fulfill({ json: { movies: [] } }));
  await page.route("**/api/movies/identify", (route) => route.fulfill({ json: { title: "The Archive" } }));
  await page.route("**/api/chat", (route) => {
    const body = route.request().postDataJSON();
    actions.push(body.action);
    if (kind === "question") expect(body).toEqual({ action: "message", message: "Who directed The Archive?" });
    else expect(body).toEqual({ action: "cover", title: "The Archive", format: null, dvdScreenFormat: null });
    return route.fulfill({ json: {
      ...base, text: kind === "cover" ? 'AI suggests "The Archive"; verify the title and year.' : "Review the film.",
      matches: [matches[0]], movie: film, confirmationId: "review-token",
    } });
  });
  await page.goto("/");
  if (kind === "question") {
    await page.getByRole("textbox", { name: "Chat with CineVault" }).fill("Who directed The Archive?");
    await page.getByRole("button", { name: "Send message" }).click();
  } else {
    await page.locator("#chat-cover").setInputFiles({
      name: "cover.png", mimeType: "image/png",
      buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64"),
    });
    await page.getByRole("button", { name: "Send message" }).click();
    await expect(page.getByText('AI suggests "The Archive"; verify the title and year.')).toBeVisible();
  }
  await expect(page.getByRole("region", { name: "Chat film details" }).getByText("A Director")).toBeVisible();
  await expect(page.getByRole("button", { name: "Confirm add The Archive (1999)" })).toBeVisible();
  expect(actions).toEqual([kind === "cover" ? "cover" : "message"]);
});

test("expired chat can be reset and messaging remains available", async ({ page }) => {
  let requests = 0;
  await page.route("**/api/catalog", (route) => route.fulfill({ json: { movies: [] } }));
  await page.route("**/api/chat", (route) => {
    requests++;
    const body = route.request().postDataJSON();
    if (body.action === "reset") return route.fulfill({ json: { ...base, text: "New chat started.", matches: [] } });
    if (body.action === "message" && body.message === "Manual title") return route.fulfill({ json: { ...base, text: "TMDB found no matches.", matches: [] } });
    return route.fulfill({ status: 410, json: { error: "This chat expired. Start a new chat." } });
  });
  await page.goto("/");
  expect(requests).toBe(0);
  const heading = page.locator(".chat-panel .section-heading");
  const newChat = page.getByRole("button", { name: "New chat", exact: true });
  await expect(newChat.locator("svg")).toBeVisible();
  await expect(heading).not.toContainText("Chat with CineVault");
  await expect(page.getByText("Chat with CineVault", { exact: true })).toHaveCount(1);
  await expect(page.getByText("Talk film.")).toHaveCount(0);
  await expect(page.getByText("Try: Do I own Interstellar?", { exact: false })).toHaveCount(0);
  await expect(page.getByText("Enter a title, ask about a film", { exact: false })).toHaveCount(0);
  for (const width of [375, 1024]) {
    await page.setViewportSize({ width, height: 812 });
    const headingBox = await heading.boundingBox();
    const buttonBox = await newChat.boundingBox();
    const labelBox = await page.getByText("Chat with CineVault", { exact: true }).boundingBox();
    expect(headingBox && buttonBox).toBeTruthy();
    expect(Math.abs((headingBox!.x + headingBox!.width) - (buttonBox!.x + buttonBox!.width))).toBeLessThan(2);
    expect(labelBox!.y - (buttonBox!.y + buttonBox!.height)).toBeLessThan(40);
  }
  await page.getByRole("textbox", { name: "Chat with CineVault" }).fill("Find The Archive");
  await page.getByRole("button", { name: "Send message" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "This chat expired." })).toBeVisible();
  await newChat.click();
  await expect(page.getByRole("log").getByText("New chat started.")).toBeVisible();
  await expect(page.getByRole("alert").filter({ hasText: "This chat expired." })).toHaveCount(0);
  await page.getByRole("textbox", { name: "Chat with CineVault" }).fill("Manual title");
  await page.getByRole("button", { name: "Send message" }).click();
  await expect(page.getByText("TMDB found no matches.")).toBeVisible();
});

test("a content-filtered message is preserved for a chat retry", async ({ page }) => {
  const title = "If I Had Legs I'd Kick You";
  const actions: string[] = [];
  await page.route("**/api/catalog", (route) => {
    expect(route.request().method()).toBe("GET");
    return route.fulfill({ json: { movies: [] } });
  });
  await page.route("**/api/chat", (route) => {
    const body = route.request().postDataJSON();
    actions.push(body.action);
    if (actions.length === 1) return route.fulfill({ status: 422, json: {
      error: "Azure's content filters blocked this chat request. Try rephrasing your message.",
    } });
    expect(body.message).toBe("Find another film");
    return route.fulfill({ json: { ...base, text: "No matches.", matches: [] } });
  });
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Find as film title" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Check my catalog" })).toHaveCount(0);
  const input = page.getByRole("textbox", { name: "Chat with CineVault" });
  await input.fill(title);
  await page.getByRole("button", { name: "Send message" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "content filters blocked" })).toBeVisible();
  await expect(input).toHaveValue(title);
  await input.fill("Find another film");
  await page.getByRole("button", { name: "Send message" }).click();
  await expect(page.getByRole("log").getByText("No matches.")).toBeVisible();
  expect(actions).toEqual(["message", "message"]);
});

test("cover lookup failure keeps the identified title for a text retry", async ({ page }) => {
  let identifications = 0;
  await page.route("**/api/catalog", (route) => route.fulfill({ json: { movies: [] } }));
  await page.route("**/api/movies/identify", (route) => {
    identifications++;
    return route.fulfill({ json: { title: "The Archive" } });
  });
  await page.route("**/api/chat", (route) => route.fulfill({
    status: 502, json: { error: "TMDB could not be reached. Try again shortly." },
  }));
  await page.goto("/");
  await page.locator("#chat-cover").setInputFiles({
    name: "cover.png", mimeType: "image/png",
    buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64"),
  });
  await page.getByRole("button", { name: "Send message" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "TMDB could not be reached" })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Chat with CineVault" })).toHaveValue("The Archive");
  await expect(page.getByAltText("Chat cover photo preview")).toBeVisible();
  expect(identifications).toBe(1);
});

test("a content-filtered cover still allows a typed title search", async ({ page }) => {
  const title = "Sex, Lies, and Videotape";
  let coverRequests = 0;
  await page.route("**/api/catalog", (route) => route.fulfill({ json: { movies: [] } }));
  await page.route("**/api/movies/identify", (route) => {
    coverRequests++;
    return route.fulfill({ status: 422, json: { error: "Azure's content filters blocked this cover identification request. Remove the attachment and try typing the film title in chat." } });
  });
  await page.route("**/api/chat", (route) => {
    expect(route.request().postDataJSON()).toEqual({ action: "message", message: title });
    return route.fulfill({ json: { ...base, text: "Choose a film.", matches: [
      { tmdbId: 1, title, originalTitle: title, year: 1989 },
    ] } });
  });
  await page.goto("/");
  await page.locator("#chat-cover").setInputFiles({
    name: "cover.png", mimeType: "image/png",
    buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64"),
  });
  await page.getByRole("button", { name: "Send message" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "content filters blocked" })).toBeVisible();
  await page.getByRole("textbox", { name: "Chat with CineVault" }).fill(title);
  await page.getByRole("button", { name: "Remove attachment" }).click();
  await page.getByRole("button", { name: "Send message" }).click();
  await expect(page.getByRole("log").getByRole("button", { name: `${title} (1989)` })).toBeVisible();
  await expect(page.getByAltText("Chat cover photo preview")).toHaveCount(0);
  expect(coverRequests).toBe(1);
});

test("chat renders model text safely and stays within the mobile viewport", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.route("**/api/catalog", (route) => route.fulfill({ json: { movies: [] } }));
  await page.route("**/api/chat", (route) => route.fulfill({
    json: { ...base, text: '<img src=x onerror="window.injected=true">', matches: [] },
  }));
  await page.goto("/");
  await page.getByRole("textbox", { name: "Chat with CineVault" }).fill("Find a film");
  await page.getByRole("button", { name: "Send message" }).click();
  await expect(page.getByRole("log").getByText('<img src=x onerror="window.injected=true">')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  expect(await page.evaluate(() => "injected" in window)).toBe(false);
  await expect(page.getByRole("log").locator("img")).toHaveCount(0);
});
