import { expect, test } from "@playwright/test";

const lines = (page: import("@playwright/test").Page) =>
  page.locator(".recharts-line-curve");
const chartSurface = (page: import("@playwright/test").Page) =>
  page.locator(".recharts-surface").last();
const groupsTable = (page: import("@playwright/test").Page) =>
  page.getByRole("table", { name: "Cache-Hitrate nach Gruppe" });

test("cache table sorting and trend selection stay URL-synced", async ({
  page,
}) => {
  await page.goto("/cache");
  await expect(page.getByRole("columnheader", { name: /Cache-Hitrate/ })).toBeVisible();
  await expect(lines(page)).toHaveCount(6);
  await page.getByRole("button", { name: "Input" }).click();
  await expect(page).toHaveURL(/[?&]cacheSort=inputTokens/);

  await page.getByRole("button", { name: "Auswahl aufheben" }).click();
  await expect(page).toHaveURL(/[?&]cacheSeries=$/);
  await expect(lines(page)).toHaveCount(1);

  // Select-all keeps the FULL table/URL selection, but the chart is capped
  // at the top 20 series by volume (+ total) — see the cap note.
  await expect(groupsTable(page).locator("tbody tr").first()).toBeVisible();
  const rowCount = await groupsTable(page).locator("tbody tr").count();
  await page.getByRole("button", { name: "Alle auswählen" }).click();
  await expect(groupsTable(page).locator("tbody input[type=checkbox]:checked")).toHaveCount(
    rowCount,
  );
  await expect(lines(page)).toHaveCount(Math.min(rowCount, 20) + 1);
  const lineStyles = await lines(page).evaluateAll((paths) =>
    paths.map(
      (path) =>
        `${path.getAttribute("stroke")}|${path.getAttribute("stroke-dasharray") ?? ""}`,
    ),
  );
  expect(new Set(lineStyles).size).toBe(lineStyles.length);
  if (rowCount > 20) {
    await expect(page.getByRole("note")).toContainText(/Top 20/);
  }
});

test("global filter chip clear controls meet the 24px target size", async ({
  page,
}) => {
  await page.goto("/cache?period=2026-03-03&pperiod=day&project=fixture");
  for (const selector of [".badge-primary button", ".badge-secondary button"]) {
    const clearButton = page.locator(selector);
    await expect(clearButton).toBeVisible();
    const box = await clearButton.boundingBox();
    expect(box?.width).toBeGreaterThanOrEqual(24);
    expect(box?.height).toBeGreaterThanOrEqual(24);
  }
});

test("a table checkbox toggles its group's trend line", async ({ page }) => {
  await page.goto("/cache");
  const firstGroup = groupsTable(page).locator("tbody tr").first();
  const checkbox = firstGroup.locator('input[type="checkbox"]');
  await expect(checkbox).not.toBeChecked();
  const linesBefore = await lines(page).count();
  await checkbox.click();
  await expect(checkbox).toBeChecked();
  await expect(lines(page)).toHaveCount(linesBefore + 1);
  // The checkbox keeps focus after the toggle (no remount of the table).
  await expect(checkbox).toBeFocused();
});

test("select-all refetch uses the committed series selection", async ({ page }) => {
  await page.goto("/cache");
  await expect(groupsTable(page).locator("tbody tr").first()).toBeVisible();
  const rowCount = await groupsTable(page).locator("tbody tr").count();
  const trendResponse = page.waitForResponse((response) => {
    if (!response.url().includes("/api/stats/cache-trend")) return false;
    const url = new URL(response.url());
    return url.searchParams.getAll("series").length === Math.min(rowCount, 20);
  });

  await page.getByRole("button", { name: "Alle auswählen" }).click();
  await trendResponse;
  await expect(lines(page)).toHaveCount(Math.min(rowCount, 20) + 1);
});

test("clicking a cache trend point activates a global day filter", async ({
  page,
}) => {
  await page.goto("/cache");
  await page.getByRole("button", { name: "Alle auswählen" }).click();
  const totalLine = lines(page).first();
  await expect(totalLine).toBeVisible();
  const rowCount = await groupsTable(page).locator("tbody tr").count();
  await expect(lines(page)).toHaveCount(Math.min(rowCount, 20) + 1);
  const box = await totalLine.boundingBox();
  expect(box).not.toBeNull();
  await page.mouse.click(box!.x + box!.width / 2, box!.y + box!.height / 2);
  await expect(page).toHaveURL(/[?&]period=\d{4}-\d{2}-\d{2}/);
  await expect(page).toHaveURL(/[?&]pperiod=day/);
  const dayParams = new URL(page.url()).searchParams;
  expect(dayParams.get("period")).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  expect(dayParams.get("pperiod")).toBe("day");
  // Atomic settle check: a bare count poll can pass on the PREVIOUS range's
  // rows (kept visible during the refetch) and the read can land in the
  // transient loading swap. Require: the day-scoped groups response has
  // arrived, checked count == displayed count > 0, and that pair is stable
  // well after the response.
  const clickedDay = dayParams.get("period")!;
  let dayGroupsResponseAt = 0;
  page.on("response", (response) => {
    if (!response.url().includes("/api/stats/cache-groups")) return;
    const q = new URL(response.url()).searchParams;
    if (q.get("from") === clickedDay && q.get("to") === clickedDay) {
      dayGroupsResponseAt = Date.now();
    }
  });
  let settledCount: number | null = null;
  let prevPair = "";
  await expect
    .poll(
      async () => {
        const checked = await groupsTable(page)
          .locator("tbody input[type=checkbox]:checked")
          .count();
        const shown = await page
          .getByText(/^\d+ Gruppen ausgewählt$/)
          .innerText()
          .catch(() => "");
        const pair = `${checked}/${shown}`;
        const settled =
          dayGroupsResponseAt > 0 &&
          Date.now() - dayGroupsResponseAt > 1200 &&
          checked > 0 &&
          Number.parseInt(shown, 10) === checked &&
          pair === prevPair;
        if (settled) settledCount = checked;
        prevPair = pair;
        return settled;
      },
      { timeout: 20_000 },
    )
    .toBe(true);
  const selectedCount = settledCount!;
  await expect(
    page.getByText(`${selectedCount} Gruppen ausgewählt`, { exact: true }),
  ).toBeVisible();
  const dayChart = chartSurface(page);
  const dayChartBox = await dayChart.boundingBox();
  expect(dayChartBox).not.toBeNull();
  await page.mouse.click(
    dayChartBox!.x + dayChartBox!.width / 2,
    dayChartBox!.y + dayChartBox!.height * 0.45,
  );
  await expect(page).not.toHaveURL(/[?&]period=/);
  await expect(page).not.toHaveURL(/[?&]pperiod=/);
  const clearedParams = new URL(page.url()).searchParams;
  expect(clearedParams.has("period")).toBe(false);
  expect(clearedParams.has("pperiod")).toBe(false);
});

test("hovering a cache trend point shows daily context", async ({ page }) => {
  await page.goto("/cache");
  const groupLine = lines(page).nth(1);
  await expect(groupLine).toBeVisible();
  const point = await groupLine.evaluate((path) => {
    const svgPath = path as SVGPathElement;
    const localPoint = svgPath.getPointAtLength(
      svgPath.getTotalLength() / 2,
    );
    const matrix = svgPath.getScreenCTM();
    const screenPoint = new DOMPoint(localPoint.x, localPoint.y).matrixTransform(
      matrix!,
    );
    return {
      x: screenPoint.x,
      y: screenPoint.y,
      label: svgPath.getAttribute("name"),
    };
  });
  await page.mouse.move(point.x, point.y);

  const tooltip = page.getByTestId("cache-trend-tooltip");
  await expect(tooltip).toBeVisible();
  await expect(tooltip).toContainText(/202\d/);
  await expect(tooltip).toContainText("Gesamt");
  await expect(tooltip).toContainText(point.label!);
  await expect(tooltip).toContainText("Nachrichten");
  await expect(tooltip).toContainText("Cache-Read");
  await expect(tooltip).toContainText("Cache-Write");
  await expect(tooltip.locator(".overflow-y-auto")).toHaveCount(0);
});

test("keyboard navigation exposes selected series and Enter selects the day", async ({
  page,
}) => {
  await page.goto("/cache");
  // A currently charted (checked) group's label must appear in the keyboard
  // tooltip, not only "Gesamt".
  await expect(
    groupsTable(page).locator('tbody input[type="checkbox"]:checked').first(),
  ).toBeVisible();
  const checkedRow = groupsTable(page)
    .locator("tbody tr")
    .filter({ has: page.locator('input[type="checkbox"]:checked') })
    .first();
  await expect(checkedRow.locator('input[type="checkbox"]')).toBeChecked();
  const chartedLabel = (
    await checkedRow.locator("th").innerText()
  ).trim();

  const chart = chartSurface(page);
  await chart.focus();
  await expect(chart).toBeFocused();
  // The interactive chart must not be exposed as an image.
  expect(await chart.getAttribute("role")).not.toBe("img");

  // The trend is sparse: early days may have only the total series. Walk
  // forward until a day where a charted series has data, then require that
  // series (not just "Gesamt") in the keyboard tooltip.
  const tooltip = page.getByTestId("cache-trend-tooltip");
  let exposedChartedLabel = false;
  for (let i = 0; i < 160 && !exposedChartedLabel; i++) {
    await page.keyboard.press("ArrowRight");
    if (await tooltip.isVisible().catch(() => false)) {
      const text = await tooltip.innerText().catch(() => "");
      exposedChartedLabel = text.includes("Gesamt") && text.includes(chartedLabel);
    }
  }
  expect(exposedChartedLabel).toBe(true);
  await expect(tooltip).toContainText("Nachrichten");

  // Enter commits the keyboard-focused day as the global day filter, and
  // focus stays inside the chart (no remount on range change).
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/[?&]pperiod=day/);
  const dayParams = new URL(page.url()).searchParams;
  expect(dayParams.get("period")).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  await expect(chartSurface(page)).toBeFocused();
});

test("daily values details table mirrors the charted series", async ({
  page,
}) => {
  await page.goto("/cache");
  await page.getByText("Tageswerte anzeigen").click();
  const table = page.locator("details table");
  await expect(table).toBeVisible();
  await expect(table).toContainText("Gesamt");
  const headerCount = await table.locator("thead th").count();
  expect(headerCount).toBeGreaterThan(2);
  await expect(table.locator("tbody tr").first()).toContainText("%");
});

test("dragging directly across the chart selects and filters a date range", async ({
  page,
}) => {
  const cacheGroupRequests: string[] = [];
  const cacheTrendRequests: string[] = [];
  page.on("request", (request) => {
    if (/\/api\/stats\/cache-groups\?/.test(request.url()))
      cacheGroupRequests.push(request.url());
    if (/\/api\/stats\/cache-trend\?/.test(request.url()))
      cacheTrendRequests.push(request.url());
  });
  await page.goto("/cache");
  const chart = chartSurface(page);
  await expect(chart).toBeVisible();
  const box = await chart.boundingBox();
  expect(box).not.toBeNull();
  await page.mouse.move(box!.x + box!.width * 0.85, box!.y + box!.height * 0.45);
  await page.mouse.down();
  await page.mouse.move(box!.x + box!.width * 0.15, box!.y + box!.height * 0.45);
  await page.mouse.up();

  await expect(page).toHaveURL(/[?&]pperiod=range/);
  const params = new URL(page.url()).searchParams;
  const from = params.get("period");
  const to = params.get("periodEnd");
  expect(from).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  expect(to).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  const isBoundedToSelection = (requestUrl: string) => {
    const requestParams = new URL(requestUrl).searchParams;
    return requestParams.get("from") === from && requestParams.get("to") === to;
  };
  await expect
    .poll(() => cacheGroupRequests.some(isBoundedToSelection))
    .toBe(true);
  await expect
    .poll(() => cacheTrendRequests.some(isBoundedToSelection))
    .toBe(true);
});

test("labelled date controls select a range without drag or brush", async ({
  page,
}) => {
  const cacheTrendRequests: string[] = [];
  page.on("request", (request) => {
    if (/\/api\/stats\/cache-trend\?/.test(request.url()))
      cacheTrendRequests.push(request.url());
  });
  await page.goto("/cache");

  // No Brush sliders: range selection is drag-on-chart or the date controls.
  await expect(page.locator(".recharts-brush")).toHaveCount(0);

  await page.getByLabel("Von").fill("2026-08-03");
  await page.getByLabel("Bis").fill("2026-08-19");
  await page.getByRole("button", { name: "Zeitraum übernehmen" }).click();

  await expect(page).toHaveURL(/[?&]pperiod=range/);
  const params = new URL(page.url()).searchParams;
  expect(params.get("period")).toBe("2026-08-03");
  expect(params.get("periodEnd")).toBe("2026-08-19");
  // Focus stays on the Apply button after the commit (no remount).
  await expect(
    page.getByRole("button", { name: "Zeitraum übernehmen" }),
  ).toBeFocused();
  // The trend request for the range is bounded by the explicit from/to.
  await expect
    .poll(() =>
      cacheTrendRequests.some((u) => {
        const q = new URL(u).searchParams;
        return q.get("from") === "2026-08-03" && q.get("to") === "2026-08-19";
      }),
    )
    .toBe(true);

  // Clearing via the chip preserved the other params (periodEnd gone too).
  await page.locator(".badge-secondary button").click();
  await expect(page).not.toHaveURL(/[?&]period=/);
  await expect(page).not.toHaveURL(/[?&]periodEnd=/);
});

test("grouping buttons keep focus after switching the grouping", async ({
  page,
}) => {
  await page.goto("/cache");
  const familyButton = page.getByRole("button", { name: "Family" });
  await familyButton.click();
  await expect(page).toHaveURL(/[?&]cacheBy=family/);
  await expect(familyButton).toBeFocused();
});

test("latest fetcher: grouping switches refetch with the new groupBy", async ({
  page,
}) => {
  // Regression: signature-triggered refetch() must invoke the LATEST fetcher
  // (new groupBy), not the closure captured at mount. Assert on the actual
  // post-click requests, across two consecutive switches.
  const trendRequests: string[] = [];
  const groupRequests: string[] = [];
  page.on("request", (request) => {
    if (/\/api\/stats\/cache-trend\?/.test(request.url()))
      trendRequests.push(request.url());
    if (/\/api\/stats\/cache-groups\?/.test(request.url()))
      groupRequests.push(request.url());
  });
  const groupByOf = (urls: string[]) =>
    urls.map((u) => new URL(u).searchParams.get("groupBy"));

  await page.goto("/cache");
  await expect(lines(page)).toHaveCount(6);

  for (const next of ["Family", "Provider"] as const) {
    const trendBefore = trendRequests.length;
    const groupBefore = groupRequests.length;
    await page.getByRole("button", { name: next }).click();
    const expected = next.toLowerCase();
    await expect
      .poll(() => groupByOf(trendRequests.slice(trendBefore)).includes(expected))
      .toBe(true);
    await expect
      .poll(() => groupByOf(groupRequests.slice(groupBefore)).includes(expected))
      .toBe(true);
    await expect(lines(page)).toHaveCount(6);
  }
});

test("cache table scrolls in its region on mobile with sticky context", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/cache");
  const region = page.getByRole("region", {
    name: "Cache-Hitrate nach Gruppe",
  });
  await expect(region).toBeVisible();

  // The page itself never overflows horizontally; the table scrolls inside
  // its labelled region instead of being cut off.
  const pageOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(pageOverflow).toBeLessThanOrEqual(1);

  await region.focus();
  await expect(region).toBeFocused();
  await region.evaluate((el) => {
    el.scrollLeft = 260;
  });
  await expect
    .poll(() => region.evaluate((el) => el.scrollLeft))
    .toBeGreaterThan(0);

  // The group label column stays visible (sticky) while scrolled right.
  const firstLabelBox = await groupsTable(page)
    .locator("tbody tr")
    .first()
    .locator("th")
    .boundingBox();
  expect(firstLabelBox).not.toBeNull();
  expect(firstLabelBox!.x).toBeGreaterThanOrEqual(0);
  expect(firstLabelBox!.x).toBeLessThan(390);

  await page.screenshot({ path: "test-results/cache-mobile.png" });
});
