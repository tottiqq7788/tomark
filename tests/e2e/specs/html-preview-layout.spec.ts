import { mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { mockAppIpc } from "../helpers/tauriMocks";

const specDir = path.dirname(fileURLToPath(import.meta.url));
const fixturePath = path.resolve(
  specDir,
  "../../../..",
  "test/01-basic-styled.html",
);
const fixtureSource = readFileSync(fixturePath, "utf8");
const screenshotPath =
  process.env.TOMARK_HTML_PREVIEW_SCREENSHOT ??
  path.resolve(specDir, "../artifacts/html-preview-root-fit.png");

describe("HTML embedded preview root layout", () => {
  async function mockFixtureLoad() {
    await mockAppIpc();
    const loadMock = await browser.tauri.mock("load_markdown_document");
    await loadMock.mockResolvedValue({
      path: fixturePath,
      content: fixtureSource,
      format: {
        lineEnding: "lf",
        hasBom: false,
        encoding: "utf8",
        confidence: "certain",
        source: "default",
        allowDirectOverwrite: true,
      },
    });
  }

  it("opens the real HTML fixture and fills the preview pane", async () => {
    await browser.url("/");
    await mockFixtureLoad();
    await browser.waitUntil(
      async () =>
        browser.execute(() =>
          Boolean(
            (
              window as unknown as {
                __tomarkE2e?: { openDocumentAtPath?: unknown };
              }
            ).__tomarkE2e?.openDocumentAtPath,
          ),
        ),
      { timeout: 15_000, timeoutMsg: "missing openDocumentAtPath e2e hook" },
    );

    const opened = await browser.execute(async (filePath) => {
      const hook = (
        window as unknown as {
          __tomarkE2e?: {
            openDocumentAtPath?: (value: string) => Promise<boolean>;
          };
        }
      ).__tomarkE2e?.openDocumentAtPath;
      return hook ? hook(filePath) : false;
    }, fixturePath);
    if (!opened) {
      const diagnostics = await browser.execute(() => ({
        status: document.querySelector(".status-bar")?.textContent ?? "",
        bodyText: document.body.textContent?.slice(-500) ?? "",
        currentPath:
          (
            window as unknown as {
              __tomarkE2e?: { getDocumentPath?: () => string | null };
            }
          ).__tomarkE2e?.getDocumentPath?.() ?? null,
      }));
      throw new Error(
        `failed to open HTML fixture: ${JSON.stringify(diagnostics)}`,
      );
    }

    await browser.waitUntil(
      async () =>
        browser.execute(() => {
          const host = document.querySelector(
            '[data-testid="preview-html-fallback"]',
          );
          return Boolean(
            host?.shadowRoot?.querySelector(
              '[data-preview-html-body] .card',
            ),
          );
        }),
      { timeout: 15_000, timeoutMsg: "HTML fixture preview did not mount" },
    );

    const layout = await browser.execute(() => {
      const pane = document.querySelector(".preview-pane") as HTMLElement;
      const host = document.querySelector(
        '[data-testid="preview-html-fallback"]',
      ) as HTMLElement;
      const body = host.shadowRoot?.querySelector(
        "[data-preview-html-body]",
      ) as HTMLElement;
      const firstHeading = body.querySelector("h1") as HTMLElement;
      const card = body.querySelector(".card") as HTMLElement;
      const paneRect = pane.getBoundingClientRect();
      const hostRect = host.getBoundingClientRect();
      const bodyRect = body.getBoundingClientRect();
      const firstHeadingRect = firstHeading.getBoundingClientRect();
      const cardRect = card.getBoundingClientRect();
      const bodyStyle = getComputedStyle(body);

      return {
        paneWidth: paneRect.width,
        hostWidth: hostRect.width,
        bodyWidth: bodyRect.width,
        bodyTopGap: bodyRect.top - hostRect.top,
        bodyLeftGap: bodyRect.left - paneRect.left,
        bodyRightGap: paneRect.right - bodyRect.right,
        firstHeadingTopGap: firstHeadingRect.top - bodyRect.top,
        cardLeftGap: cardRect.left - bodyRect.left,
        cardRightGap: bodyRect.right - cardRect.right,
        bodyDisplay: bodyStyle.display,
        bodyMarginLeft: bodyStyle.marginLeft,
        bodyMarginRight: bodyStyle.marginRight,
        bodyMaxWidth: bodyStyle.maxWidth,
        bodyBackground: bodyStyle.backgroundColor,
      };
    });

    expect(layout.hostWidth).toBeGreaterThanOrEqual(layout.paneWidth - 1);
    expect(layout.bodyWidth).toBeGreaterThanOrEqual(layout.paneWidth - 1);
    expect(Math.abs(layout.bodyTopGap)).toBeLessThanOrEqual(1);
    expect(Math.abs(layout.bodyLeftGap)).toBeLessThanOrEqual(1);
    expect(Math.abs(layout.bodyRightGap)).toBeLessThanOrEqual(1);
    expect(layout.firstHeadingTopGap).toBeGreaterThan(0);
    expect(layout.cardLeftGap).toBeLessThan(40);
    expect(layout.cardRightGap).toBeLessThan(40);
    expect(layout.bodyDisplay).toBe("flow-root");
    expect(layout.bodyMarginLeft).toBe("0px");
    expect(layout.bodyMarginRight).toBe("0px");
    expect(layout.bodyMaxWidth).toBe("none");
    expect(layout.bodyBackground).not.toBe("rgba(0, 0, 0, 0)");

    mkdirSync(path.dirname(screenshotPath), { recursive: true });
    await browser.saveScreenshot(screenshotPath);
    console.log(`HTML_PREVIEW_SCREENSHOT=${screenshotPath}`);
    console.log(`HTML_PREVIEW_LAYOUT=${JSON.stringify(layout)}`);
  });
});
