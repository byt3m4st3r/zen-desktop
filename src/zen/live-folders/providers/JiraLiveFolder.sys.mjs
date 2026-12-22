// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/.

import { nsZenLiveFolderProvider } from "resource:///modules/zen/ZenLiveFolder.sys.mjs";

const lazy = {};

ChromeUtils.defineESModuleGetters(lazy, {
  PlacesUtils: "resource://gre/modules/PlacesUtils.sys.mjs",
  ZenLittleWindow:
    "resource:///modules/zen/littlewindow/ZenLittleWindow.sys.mjs",
});

ChromeUtils.defineLazyGetter(
  lazy,
  "l10n",
  () => new Localization(["browser/zen-live-folders.ftl"]),
);

const FALLBACK_ICON = "chrome://browser/content/zen-images/favicons/jira.svg";
const PAGE_SIZE = 100;
const MAX_PAGES = 100;
const MAX_ITEMS = 10000;
const ISSUE_KEY_REGEX = /^([A-Z][A-Z0-9_]*)-[0-9]+$/i;

export class nsJiraLiveFolderProvider extends nsZenLiveFolderProvider {
  static type = "jira";

  constructor({ id, state, manager }) {
    super({ id, state, manager });

    this.state.url = state.url;
    this.state.options = state.options ?? {};
    this.state.options.projectExcludes = new Set(
      this.state.options.projectExcludes ?? [],
    );
    this.state.projects = new Set(state.projects ?? []);
  }

  get #server() {
    return this.state.url;
  }

  async fetchItems() {
    try {
      const jql = this.#buildJql();
      if (!jql) {
        return "zen-live-folder-jira-no-filter";
      }

      const signedIn = await this.#checkSignIn();
      if (signedIn !== true) {
        return signedIn;
      }

      const issues = new Map();
      let invalidCount = 0;
      let startAt = 0;
      for (let page = 0; page < MAX_PAGES; page++) {
        const params = new URLSearchParams({
          jql,
          fields: "summary,status,project,created",
          maxResults: PAGE_SIZE,
          startAt,
        });
        const response = await this.#getJson(
          `${this.#server}/rest/api/2/search?${params}`,
        );
        if (typeof response === "string") {
          return response;
        }

        const pageIssues = response.issues;
        if (!Array.isArray(pageIssues)) {
          return "zen-live-folder-failed-fetch";
        }

        for (const issue of pageIssues) {
          const item = this.#toItem(issue);
          if (item) {
            issues.set(item.id, item);
          } else {
            invalidCount++;
          }
        }

        startAt += pageIssues.length;
        if (
          !pageIssues.length ||
          startAt >= (response.total ?? 0) ||
          issues.size >= MAX_ITEMS
        ) {
          break;
        }
      }

      // Only unexpected data, for example a changed API, must not close every tab.
      if (invalidCount && !issues.size) {
        return "zen-live-folder-failed-fetch";
      }

      this.state.projects = new Set(
        Array.from(issues.values(), (item) => item.project),
      );

      const icon = await this.#getIcon();
      return Array.from(issues.values(), ({ project, ...item }) => ({
        ...item,
        icon,
      }));
    } catch (error) {
      console.error("Error fetching Jira issues:", error);
      return "zen-live-folder-failed-fetch";
    }
  }

  #buildJql() {
    const options = this.state.options;
    const owners = [
      [options.assignedMe ?? true, "assignee = currentUser()"],
      [options.reportedMe ?? false, "reporter = currentUser()"],
      [options.watching ?? false, "watcher = currentUser()"],
    ]
      .filter(([enabled]) => enabled)
      .map(([, clause]) => clause);
    // Category keys do not depend on the language of the Jira server.
    const categories = [
      [options.todo ?? true, "new"],
      [options.inProgress ?? true, "indeterminate"],
    ]
      .filter(([enabled]) => enabled)
      .map(([, key]) => key);

    if (!owners.length || !categories.length) {
      return null;
    }

    const clauses = [
      `statusCategory IN (${categories.join(", ")})`,
      `(${owners.join(" OR ")})`,
    ];
    const excluded = Array.from(
      options.projectExcludes,
      (project) => `"${String(project).replace(/["\\]/g, "\\$&")}"`,
    );
    if (excluded.length) {
      clauses.push(`project NOT IN (${excluded.join(", ")})`);
    }

    return `${clauses.join(" AND ")} ORDER BY created DESC, key ASC`;
  }

  // Returns true, or the error id to show.
  async #checkSignIn() {
    const result = await this.#getJson(`${this.#server}/rest/api/2/myself`);
    return typeof result === "string" ? result : true;
  }

  // Returns the parsed body, or the error id to show.
  async #getJson(url) {
    const { text, status, finalUrl } = await this.fetch(url, {
      headers: { Accept: "application/json" },
    });

    if (status === 401) {
      return "zen-live-folder-jira-no-auth";
    }
    // A redirect to another origin is a single sign-on page.
    const finalPage = new URL(finalUrl ?? url);
    if (finalPage.origin !== new URL(this.#server).origin) {
      return "zen-live-folder-jira-no-auth";
    }
    if (status !== 200) {
      return "zen-live-folder-failed-fetch";
    }

    try {
      return JSON.parse(text);
    } catch {
      // A page that is not JSON after a redirect is the login page.
      // Without a redirect, the server or a proxy is failing.
      return finalPage.pathname === new URL(url).pathname
        ? "zen-live-folder-failed-fetch"
        : "zen-live-folder-jira-no-auth";
    }
  }

  #toItem(issue) {
    const key = issue?.key;
    const projectKey = issue?.fields?.project?.key;
    const match = typeof key === "string" && key.match(ISSUE_KEY_REGEX);
    if (
      !match ||
      !issue.id ||
      typeof projectKey !== "string" ||
      match[1].toUpperCase() !== projectKey.toUpperCase()
    ) {
      return null;
    }

    return {
      id: String(issue.id),
      title: `${key} · ${issue.fields.summary ?? ""}`,
      subtitle: issue.fields.status?.name,
      url: `${this.#server}/browse/${encodeURIComponent(key)}`,
      project: projectKey,
    };
  }

  async #getIcon() {
    try {
      const favicon = await lazy.PlacesUtils.favicons.getFaviconForPage(
        Services.io.newURI(this.#server),
      );
      return favicon?.dataURI.spec || FALLBACK_ICON;
    } catch {
      return FALLBACK_ICON;
    }
  }

  get options() {
    const excluded = this.state.options.projectExcludes;
    const projectOptions = Array.from(this.state.projects.union(excluded))
      .sort((a, b) => a.localeCompare(b))
      .map((project) => ({
        l10nId: "zen-live-folder-jira-option-project",
        l10nArgs: { project },

        key: "projectExclude",
        value: project,

        type: "checkbox",
        checked: !excluded.has(project),
      }));

    return [
      {
        l10nId: "zen-live-folder-jira-option-assigned-self",
        key: "assignedMe",
        checked: this.state.options.assignedMe ?? true,
      },
      {
        l10nId: "zen-live-folder-jira-option-reported-self",
        key: "reportedMe",
        checked: this.state.options.reportedMe ?? false,
      },
      {
        l10nId: "zen-live-folder-jira-option-watching-self",
        key: "watching",
        checked: this.state.options.watching ?? false,
      },
      { type: "separator" },
      {
        l10nId: "zen-live-folder-jira-option-status-todo",
        key: "todo",
        checked: this.state.options.todo ?? true,
      },
      {
        l10nId: "zen-live-folder-jira-option-status-in-progress",
        key: "inProgress",
        checked: this.state.options.inProgress ?? true,
      },
      { type: "separator" },
      {
        l10nId: "zen-live-folder-jira-option-project-filter",
        key: "projectExclude",
        options: projectOptions,
        disabled: !projectOptions.length,
      },
    ];
  }

  onOptionTrigger(option) {
    super.onOptionTrigger(option);

    const key = option.getAttribute("option-key");
    const checked = option.hasAttribute("checked");
    if (!this.options.some((x) => x.key === key)) {
      return;
    }

    if (key === "projectExclude") {
      const project = option.getAttribute("option-value");
      if (!project) {
        return;
      }

      const excluded = this.state.options.projectExcludes;
      if (checked) {
        excluded.delete(project);
      } else {
        excluded.add(project);
      }
    } else {
      this.state.options[key] = checked;
    }

    this.refresh();
    this.requestSave();
  }

  async onActionButtonClick(errorId) {
    super.onActionButtonClick(errorId);

    switch (errorId) {
      case "zen-live-folder-jira-no-auth": {
        const loginUrl = `${this.#server}/login.jsp`;
        const win = this.manager.window;
        if (!lazy.ZenLittleWindow.open({ openerWindow: win, url: loginUrl })) {
          win.gBrowser.selectedTab = win.gBrowser.addTrustedTab(loginUrl);
        }
        break;
      }
      case "zen-live-folder-jira-no-filter": {
        this.refresh();
        break;
      }
    }
  }

  // Returns the normalized server URL, or null if the user cancels or the URL is unsafe.
  static async promptForServerUrl(window, initialUrl = "") {
    const input = { value: initialUrl };
    const [prompt] = await lazy.l10n.formatValues([
      "zen-live-folder-jira-prompt-server-url",
    ]);
    const promptOk = Services.prompt.prompt(window, prompt, null, input, null, {
      value: null,
    });

    if (!promptOk) {
      return null;
    }

    try {
      return nsJiraLiveFolderProvider.normalizeServerUrl(input.value);
    } catch {
      window.gZenUIManager.showToast("zen-live-folder-jira-invalid-url-title", {
        descriptionId: "zen-live-folder-jira-invalid-url-description",
        timeout: 6000,
      });
    }

    return null;
  }

  // Throws if the URL is not an https URL without a user name or password.
  static normalizeServerUrl(raw) {
    const parsed = new URL((raw ?? "").trim());
    if (parsed.protocol !== "https:" || parsed.username || parsed.password) {
      throw new Error("Unsafe Jira server URL");
    }

    return parsed.origin + parsed.pathname.replace(/\/+$/, "");
  }

  serialize() {
    return {
      state: {
        ...this.state,
        projects: Array.from(this.state.projects),
        options: {
          ...this.state.options,
          projectExcludes: Array.from(this.state.options.projectExcludes),
        },
      },
    };
  }
}
