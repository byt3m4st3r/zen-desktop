// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/.

import { nsZenLiveFolderProvider } from "resource:///modules/zen/ZenLiveFolder.sys.mjs";

const lazy = {};
ChromeUtils.defineESModuleGetters(lazy, {
  ZenLittleWindow:
    "resource:///modules/zen/littlewindow/ZenLittleWindow.sys.mjs",
});

ChromeUtils.defineLazyGetter(
  lazy,
  "l10n",
  () => new Localization(["browser/zen-live-folders.ftl"])
);

const ICON = "chrome://browser/content/zen-images/favicons/azure-devops.svg";
const ANONYMOUS_USER_ID = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
const MAX_PULL_REQUESTS = 100;
const FILTERS = ["mine", "review", "both"];
// Microsoft sites on visualstudio.com that are not organizations.
const NOT_ORGANIZATIONS = ["app", "code", "devblogs", "marketplace", "www"];

export class nsAzureDevOpsLiveFolderProvider extends nsZenLiveFolderProvider {
  static type = "azure-devops";

  constructor({ id, state, manager }) {
    super({ id, state, manager });

    this.state.url = state.url;
    this.state.options = state.options ?? {};
  }

  // Get the organization URL from a cloud Azure DevOps address, or null.
  static parseOrganizationUrl(input) {
    const raw = (input ?? "").trim();
    let url;
    try {
      url = new URL(raw.includes("://") ? raw : `https://${raw}`);
    } catch {
      return null;
    }

    if (url.protocol !== "https:" && url.protocol !== "http:") {
      return null;
    }

    if (url.hostname === "dev.azure.com") {
      const organization = url.pathname.split("/")[1];
      return organization ? `https://dev.azure.com/${organization}` : null;
    }

    const [, organization] =
      url.hostname.match(/^([^.]+)\.visualstudio\.com$/) ?? [];
    if (organization && !NOT_ORGANIZATIONS.includes(organization)) {
      return `https://${url.hostname}`;
    }

    return null;
  }

  static async promptForOrganizationUrl(window, initialUrl = "") {
    const input = { value: initialUrl };
    const [prompt] = await lazy.l10n.formatValues([
      "zen-live-folder-azure-devops-prompt-url",
    ]);
    const promptOk = Services.prompt.prompt(window, prompt, null, input, null, {
      value: null,
    });

    if (!promptOk) {
      return null;
    }

    const url = this.parseOrganizationUrl(input.value);
    if (!url) {
      window.gZenUIManager.showToast(
        "zen-live-folder-azure-devops-invalid-url-title",
        {
          descriptionId: "zen-live-folder-azure-devops-invalid-url-description",
          timeout: 6000,
        }
      );
    }

    return url;
  }

  get #filter() {
    const { filter } = this.state.options;
    return FILTERS.includes(filter) ? filter : "both";
  }

  async fetchItems() {
    try {
      // connectionData is preview only, so it takes no api-version.
      const connection = await this.#getJson("_apis/connectionData");
      if (connection.errorId) {
        return connection.errorId;
      }

      const userId = connection.data.authenticatedUser?.id;
      if (!userId || userId === ANONYMOUS_USER_ID) {
        return "zen-live-folder-azure-devops-no-auth";
      }

      const searches = [];
      if (this.#filter !== "review") {
        searches.push(this.#searchPullRequests("creatorId", userId));
      }
      if (this.#filter !== "mine") {
        searches.push(
          this.#searchPullRequests("reviewerId", userId).then(result => ({
            ...result,
            // The search also returns drafts and reviews with a vote.
            pullRequests: result.pullRequests?.filter(
              pr =>
                !pr.isDraft &&
                pr.reviewers?.some(
                  reviewer => reviewer.id === userId && reviewer.vote === 0
                )
            ),
          }))
        );
      }

      const items = new Map();
      for (const { errorId, pullRequests } of await Promise.all(searches)) {
        if (errorId) {
          return errorId;
        }
        for (const pr of pullRequests) {
          items.set(pr.pullRequestId, this.#toItem(pr));
        }
      }

      return Array.from(items.values());
    } catch (error) {
      console.error("Error fetching Azure DevOps pull requests:", error);
      return "zen-live-folder-failed-fetch";
    }
  }

  async #searchPullRequests(criterion, userId) {
    const query = new URLSearchParams({
      "searchCriteria.status": "active",
      [`searchCriteria.${criterion}`]: userId,
      $top: MAX_PULL_REQUESTS,
      "api-version": "7.1",
    });
    const { data, errorId } = await this.#getJson(
      `_apis/git/pullrequests?${query}`
    );
    if (errorId) {
      return { errorId };
    }
    if (!Array.isArray(data.value)) {
      return { errorId: "zen-live-folder-failed-fetch" };
    }
    return { pullRequests: data.value };
  }

  async #getJson(path) {
    const { text, status } = await this.fetch(`${this.state.url}/${path}`, {
      headers: {
        Accept: "application/json",
        // Get a 401 instead of a redirect to the sign-in page.
        "X-TFS-FedAuthRedirect": "Suppress",
      },
    });

    // 203 is how Azure DevOps serves its sign-in page.
    if (status === 401 || status === 203) {
      return { errorId: "zen-live-folder-azure-devops-no-auth" };
    }
    if (status !== 200) {
      return { errorId: "zen-live-folder-failed-fetch" };
    }

    try {
      return { data: JSON.parse(text) };
    } catch {
      // An expired session can give an HTML page with status 200.
      return { errorId: "zen-live-folder-azure-devops-no-auth" };
    }
  }

  #toItem(pr) {
    const project = pr.repository.project.name;
    const repo = pr.repository.name;
    const repoLabel = project === repo ? repo : `${project}/${repo}`;
    const author = pr.createdBy?.displayName;

    return {
      id: `${pr.pullRequestId}`,
      title: pr.title,
      subtitle: author ? `${author} · ${repoLabel}` : repoLabel,
      icon: ICON,
      url: `${this.state.url}/${encodeURIComponent(project)}/_git/${encodeURIComponent(repo)}/pullrequest/${pr.pullRequestId}`,
    };
  }

  get options() {
    return [
      {
        l10nId: "zen-live-folder-azure-devops-option-filter",
        key: "filter",
        options: FILTERS.map(filter => ({
          l10nId: `zen-live-folder-azure-devops-filter-${filter}`,
          type: "radio",
          key: "filter",
          value: filter,
          checked: this.#filter === filter,
        })),
      },
    ];
  }

  onOptionTrigger(option) {
    super.onOptionTrigger(option);

    const value = option.getAttribute("option-value");
    if (
      option.getAttribute("option-key") !== "filter" ||
      !FILTERS.includes(value)
    ) {
      return;
    }

    this.state.options.filter = value;
    this.refresh();
    this.requestSave();
  }

  async onActionButtonClick(errorId) {
    super.onActionButtonClick(errorId);

    if (errorId === "zen-live-folder-azure-devops-no-auth") {
      const win = this.manager.window;
      const url = this.state.url;
      if (!lazy.ZenLittleWindow.open({ openerWindow: win, url })) {
        win.gBrowser.selectedTab = win.gBrowser.addTrustedTab(url);
      }
    }
  }

  serialize() {
    return {
      state: this.state,
    };
  }
}
