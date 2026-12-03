import { expect, test, type Page } from "@playwright/test";

async function seedApplicantRoute(page: Page, completeGeneral: boolean = false) {
  await page.addInitScript((generalComplete) => {
    localStorage.setItem("t4sc-application-reference", "QA-ONLY-NOT-A-REAL-APPLICATION");
    localStorage.setItem("t4sc-application-email", "playwright.qa@example.com");
    localStorage.setItem(
      "t4sc-application-route",
      JSON.stringify({
        primaryDepartment: "AI & Machine Learning",
        experienceLevel: "Beginner",
      })
    );
    if (generalComplete) {
      localStorage.setItem("t4sc-general-screening-complete", "true");
    }
  }, completeGeneral);
}

test("public home page loads", async ({ page }) => {
  const response = await page.goto("/");
  expect(response?.ok()).toBeTruthy();
  await expect(page.locator("main h1").first()).toBeVisible();
});

test("application form requires a signed-in applicant account", async ({ page }) => {
  await page.goto("/apply");
  await expect(page).toHaveURL(/applicant-access\?next=%2Fapply/);
  await expect(page.getByRole("button", { name: "Create account", exact: true })).toBeVisible();
});

test("common screening stage renders questions and written responses", async ({ page }) => {
  await seedApplicantRoute(page);
  await page.goto("/screening/general");
  await expect(page.getByRole("heading", { name: /Think it through/i })).toBeVisible();
  const questionGroups = page.locator("fieldset.question-fieldset");
  await expect(questionGroups).toHaveCount(6);
  await expect(page.locator(".question-prompt")).toHaveCount(6);
  await expect(page.locator(".answer-option")).toHaveCount(24);
  for (const group of await questionGroups.all()) {
    await expect(group).toHaveCSS("opacity", "1");
    await expect(group.locator(".question-prompt")).toBeVisible();
  }
  const writtenSection = page.locator(".written-section");
  await expect(writtenSection).toBeVisible();
  await expect(writtenSection.getByText("A team notices that many people begin an online application but do not submit it. The team wants to understand why this is happening.", { exact: true })).toBeVisible();
  await expect(writtenSection.locator("textarea").first()).toHaveAttribute("placeholder", "For this scenario, explain what you would check first and why. State any assumptions.");
  const writtenFields = writtenSection.locator("label.form-field");
  await expect(writtenFields).toHaveCount(3);
  const writtenTextareas = writtenSection.locator("textarea");
  await expect(writtenTextareas).toHaveCount(3);
  const viewport = page.viewportSize();
  for (const textarea of await writtenTextareas.all()) {
    await expect(textarea).toBeVisible();
    await expect(textarea).toHaveCSS("border-style", "solid");
    await expect(textarea).toHaveCSS("border-radius", "8px");
    const bounds = await textarea.boundingBox();
    expect(bounds).not.toBeNull();
    expect(viewport).not.toBeNull();
    expect(bounds!.width).toBeGreaterThan(0);
    expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(viewport!.width + 1);
  }
  await expect(page.getByRole("button", { name: /Start general screening/i })).toBeVisible();
});

test("department screening stage renders the selected route", async ({ page }) => {
  await seedApplicantRoute(page, true);
  await page.goto("/screening/department");
  await expect(page.getByRole("heading", { name: /Your chosen path/i })).toBeVisible();
  await expect(page.getByText("AI & Machine Learning").first()).toBeVisible();
  const questionGroups = page.locator("fieldset.question-fieldset");
  await expect(questionGroups).toHaveCount(3);
  await expect(page.locator(".question-prompt")).toHaveCount(3);
  await expect(page.locator(".answer-option")).toHaveCount(12);
  for (const group of await questionGroups.all()) {
    await expect(group).toHaveCSS("opacity", "1");
    await expect(group.locator(".question-prompt")).toBeVisible();
  }
  await expect(page.getByRole("button", { name: /Start department assessment/i })).toBeVisible();
});

test("practical assessment retries a stale checkpoint version before submission", async ({ page }) => {
  const reference = "QA-ONLY-PRACTICAL-SAVE-RETRY";
  const attemptId = "33333333-3333-4333-8333-333333333333";
  const idempotencyKey = "44444444-4444-4444-8444-444444444444";
  const attemptToken = "55555555-5555-4555-8555-555555555555";

  await page.addInitScript(({ reference, attemptId, idempotencyKey, attemptToken }) => {
    localStorage.setItem("t4sc-department-screening-complete", "true");
    localStorage.setItem("t4sc-application-reference", reference);
    localStorage.setItem("t4sc-application-email", "playwright.qa@example.com");
    localStorage.setItem(
      "t4sc-application-route",
      JSON.stringify({
        primaryDepartment: "AI & Machine Learning",
        experienceLevel: "Beginner",
      })
    );
    localStorage.setItem(
      "t4sc-attempt:" + reference + ":practical:",
      JSON.stringify({ attemptId, idempotencyKey, attemptToken })
    );
  }, { reference, attemptId, idempotencyKey, attemptToken });

  let saveRequests = 0;
  await page.route("**/api/assessments/attempts", async (route) => {
    const payload = route.request().postDataJSON();
    if (payload.action === "attempt_read") {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          attempt: {
            id: attemptId,
            pathway: "practical",
            level: "Beginner",
            status: "active",
            response: {},
            responseVersion: 3,
            lastSavedAt: "2026-12-03T17:00:00.000Z",
          },
        }),
      });
      return;
    }

    if (payload.action === "attempt_save") {
      saveRequests += 1;
      if (saveRequests === 1) {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            saved: true,
            stale: true,
            responseVersion: 4,
            lastSavedAt: "2026-12-03T17:01:00.000Z",
          }),
        });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          saved: true,
          stale: false,
          responseVersion: 5,
          lastSavedAt: "2026-12-03T17:02:00.000Z",
        }),
      });
      return;
    }

    await route.fulfill({
      status: 400,
      contentType: "application/json",
      body: JSON.stringify({ error: "Unexpected assessment-attempt action." }),
    });
  });

  await page.route("**/api/assessments", async (route) => {
    await route.fulfill({
      status: 201,
      contentType: "application/json",
      body: JSON.stringify({ id: "qa-practical-submission" }),
    });
  });

  await page.goto("/screening/practical");
  await expect(page.getByRole("button", { name: /Submit practical task/i })).toBeEnabled();

  const fields = page.locator(".written-section textarea");
  await fields.nth(0).fill("A simple solution with clear inputs and expected outputs.");
  await fields.nth(1).fill("I separated the work into small steps and checked each assumption.");
  await fields.nth(2).fill("I assumed the supplied examples are representative of normal use.");
  await fields.nth(3).fill("I checked normal inputs, empty inputs and unexpected values.");
  await fields.nth(4).fill("I would improve validation and add more edge-case tests.");

  await page.getByRole("button", { name: /Submit practical task/i }).click();
  await expect(page).toHaveURL(/\/screening\/complete$/);
  expect(saveRequests).toBe(2);
});

test("private status API rejects an unauthenticated browser request", async ({ request }) => {
  const response = await request.post("/api/applications/status", {
    data: { reference: "T4SC-TESTONLY", email: "playwright.qa@example.com" },
  });
  expect(response.status()).toBe(401);
});

test("reviewer API rejects an unauthenticated browser request", async ({ request }) => {
  const response = await request.post("/api/reviewer", {
    data: { action: "note", reference: "T4SC-TESTONLY", note: "QA test only; must not be saved." },
  });
  expect(response.status()).toBe(401);
});

test("account deletion API rejects an unauthenticated browser request", async ({ request }) => {
  const response = await request.post("/api/account/delete", {
    data: { password: "qa-only-password-not-valid", confirmation: "DELETE" },
  });
  expect(response.status()).toBe(401);
});

test("public admissions guide does not publish unvalidated scores or pass bands", async ({ page }) => {
  await page.goto("/admissions");
  await expect(page.getByRole("heading", { name: /Potential over/i })).toBeVisible();
  await expect(page.getByText(/70–100/)).toHaveCount(0);
  await expect(page.getByText(/55–69/)).toHaveCount(0);
  await expect(page.getByText(/35 points/)).toHaveCount(0);
  await expect(page.getByText(/full scoring rubrics are still under validation/i)).toBeVisible();
});

test("Learning Potential is clearly marked as not yet enabled", async ({ page }) => {
  await page.goto("/assessments");
  await expect(page.getByRole("heading", { name: /Learning potential component/i })).toBeVisible();
  await expect(page.getByText(/Under validation — not currently enabled/i)).toBeVisible();
});
